import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.Map;

/**
 * Splitr V2 Java Backend (zero external libraries)
 *
 * Routes:
 *   GET  /api/health -> confirms the server is alive
 *   GET  /api/data   -> loads members, expenses, and payments from data.json
 *   PUT  /api/data   -> validates data, backs up data.json.bak, and saves data.json
 *   GET  /           -> serves index.html, style.css, and app.js
 *
 * Run from the splitr folder:
 *   javac Server.java
 *   java Server
 */
public class Server {

    private static final int PORT = 8080;
    private static final int MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety limit
    private static final Path DATA_FILE = Paths.get("data.json");
    private static final Path BACKUP_FILE = Paths.get("data.json.bak");
    private static final String DEFAULT_DATA = "{\"members\":[],\"expenses\":[],\"payments\":[]}";

    // Only allow serving these exact frontend files (good security habit)
    private static final Map<String, String> STATIC_FILES = new HashMap<>();
    static {
        STATIC_FILES.put("/", "index.html");
        STATIC_FILES.put("/index.html", "index.html");
        STATIC_FILES.put("/style.css", "style.css");
        STATIC_FILES.put("/app.js", "app.js");
        STATIC_FILES.put("/manifest.json", "manifest.json");
        STATIC_FILES.put("/sw.js", "sw.js");
        STATIC_FILES.put("/icon.svg", "icon.svg");
    }

    public static void main(String[] args) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(PORT), 0);

        // Route 1: Health check (handy way to confirm your backend is running)
        server.createContext("/api/health", Server::handleHealth);

        // Route 2: Data API (frontend <-> backend communication)
        server.createContext("/api/data", Server::handleApiData);

        // Route 3: Static frontend files (HTML, CSS, JS)
        server.createContext("/", Server::handleStaticFile);

        server.setExecutor(null);
        server.start();

        System.out.println("Splitr V2 server is running at http://localhost:" + PORT);
        System.out.println("Health check: http://localhost:" + PORT + "/api/health");
        System.out.println("Data file:    " + DATA_FILE.toAbsolutePath());
        System.out.println("Press Ctrl + C to stop the server.");
    }

    private static void handleHealth(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            String msg = "{\"error\":\"Method not allowed. Use GET.\"}";
            sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
            return;
        }

        String json = "{\"status\":\"ok\",\"app\":\"Splitr\",\"version\":\"2.0\"}";
        System.out.println("[API] GET /api/health -> 200");
        sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
    }

    private static void handleApiData(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();

        if ("GET".equalsIgnoreCase(method)) {
            String json = DEFAULT_DATA;
            if (Files.exists(DATA_FILE)) {
                byte[] bytes = Files.readAllBytes(DATA_FILE);
                String content = new String(bytes, StandardCharsets.UTF_8).trim();
                if (!content.isEmpty()) {
                    json = content;
                }
            }
            System.out.println("[API] GET /api/data -> 200");
            sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
            return;
        }

        if ("PUT".equalsIgnoreCase(method)) {
            byte[] bodyBytes = readStreamWithLimit(exchange.getRequestBody(), MAX_BODY_BYTES);
            if (bodyBytes == null) {
                String error = "{\"error\":\"Request body is too large (max 1 MB).\"}";
                System.out.println("[API] PUT /api/data -> 413 (too large)");
                sendResponse(exchange, 413, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String body = new String(bodyBytes, StandardCharsets.UTF_8).trim();

            // Basic server-side validation: never blindly trust incoming data
            String validationError = validatePayload(body);
            if (validationError != null) {
                String error = "{\"error\":\"" + validationError + "\"}";
                System.out.println("[API] PUT /api/data -> 400 (" + validationError + ")");
                sendResponse(exchange, 400, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
                return;
            }

            // Keep a backup of the previous data.json before overwriting it
            if (Files.exists(DATA_FILE)) {
                Files.copy(DATA_FILE, BACKUP_FILE, StandardCopyOption.REPLACE_EXISTING);
            }

            Files.write(DATA_FILE, body.getBytes(StandardCharsets.UTF_8));
            System.out.println("[API] PUT /api/data -> 200 (backup updated + data.json saved)");
            String ok = "{\"status\":\"saved\"}";
            sendResponse(exchange, 200, "application/json; charset=UTF-8", ok.getBytes(StandardCharsets.UTF_8));
            return;
        }

        String msg = "{\"error\":\"Method not allowed. Use GET or PUT.\"}";
        sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Lightweight JSON check without external libraries.
     * Returns null when valid, or a short error message when invalid.
     */
    private static String validatePayload(String body) {
        if (!body.startsWith("{") || !body.endsWith("}")) {
            return "Request body must be a JSON object.";
        }
        if (!body.contains("\"members\"") || !body.contains("\"expenses\"")) {
            return "Data must include members and expenses.";
        }
        return null;
    }

    private static void handleStaticFile(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            sendResponse(exchange, 405, "text/plain; charset=UTF-8",
                    "Method Not Allowed".getBytes(StandardCharsets.UTF_8));
            return;
        }

        String path = exchange.getRequestURI().getPath();
        String fileName = STATIC_FILES.get(path);

        if (fileName == null) {
            sendResponse(exchange, 404, "text/plain; charset=UTF-8",
                    "404 Not Found".getBytes(StandardCharsets.UTF_8));
            return;
        }

        Path filePath = Paths.get(fileName);
        if (!Files.exists(filePath)) {
            sendResponse(exchange, 404, "text/plain; charset=UTF-8",
                    ("File missing: " + fileName).getBytes(StandardCharsets.UTF_8));
            return;
        }

        byte[] content = Files.readAllBytes(filePath);
        sendResponse(exchange, 200, getContentType(fileName), content);
    }

    private static String getContentType(String fileName) {
        if (fileName.endsWith(".html")) return "text/html; charset=UTF-8";
        if (fileName.endsWith(".css")) return "text/css; charset=UTF-8";
        if (fileName.endsWith(".js")) return "application/javascript; charset=UTF-8";
        if (fileName.endsWith(".json")) return "application/manifest+json; charset=UTF-8";
        if (fileName.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    private static void sendResponse(HttpExchange exchange, int statusCode, String contentType, byte[] body)
            throws IOException {
        exchange.getResponseHeaders().set("Content-Type", contentType);
        // Tell the browser not to cache old files while we're actively building
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(statusCode, body.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(body);
        }
    }

    // Reads the request body while stopping early if it exceeds maxBytes
    private static byte[] readStreamWithLimit(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        int total = 0;
        int bytesRead;
        while ((bytesRead = in.read(chunk)) != -1) {
            total += bytesRead;
            if (total > maxBytes) {
                return null;
            }
            buffer.write(chunk, 0, bytesRead);
        }
        return buffer.toByteArray();
    }
}

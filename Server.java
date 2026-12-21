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
import java.util.HashMap;
import java.util.Map;

/**
 * Splitr Java Backend (zero external libraries)
 *
 * Uses the HTTP server built directly into the JDK to:
 *   1. Serve the frontend files (index.html, style.css, app.js)
 *   2. Provide a simple API to load and save app data in data.json:
 *        - GET /api/data  -> returns saved JSON data
 *        - PUT /api/data  -> saves updated JSON data to data.json
 *
 * Run from the splitr folder:
 *   javac Server.java
 *   java Server
 * Then open: http://localhost:8080
 */
public class Server {

    private static final int PORT = 8080;
    private static final Path DATA_FILE = Paths.get("data.json");
    private static final String DEFAULT_DATA = "{\"members\":[],\"expenses\":[]}";

    // Only allow serving these exact frontend files (good security habit)
    private static final Map<String, String> STATIC_FILES = new HashMap<>();
    static {
        STATIC_FILES.put("/", "index.html");
        STATIC_FILES.put("/index.html", "index.html");
        STATIC_FILES.put("/style.css", "style.css");
        STATIC_FILES.put("/app.js", "app.js");
    }

    public static void main(String[] args) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(PORT), 0);

        // Route 1: Data API (frontend <-> backend communication)
        server.createContext("/api/data", Server::handleApiData);

        // Route 2: Static frontend files (HTML, CSS, JS)
        server.createContext("/", Server::handleStaticFile);

        server.setExecutor(null); // Use default executor
        server.start();

        System.out.println("Splitr server is running at http://localhost:" + PORT);
        System.out.println("Data will be saved to: " + DATA_FILE.toAbsolutePath());
        System.out.println("Press Ctrl + C to stop the server.");
    }

    private static void handleApiData(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();

        if ("GET".equalsIgnoreCase(method)) {
            // Read saved JSON from data.json (or return empty default if first run)
            String json = DEFAULT_DATA;
            if (Files.exists(DATA_FILE)) {
                byte[] bytes = Files.readAllBytes(DATA_FILE);
                String content = new String(bytes, StandardCharsets.UTF_8).trim();
                if (!content.isEmpty()) {
                    json = content;
                }
            }
            sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
            return;
        }

        if ("PUT".equalsIgnoreCase(method)) {
            // Read the JSON sent by the browser and save it to data.json
            byte[] bodyBytes = readStream(exchange.getRequestBody());
            String body = new String(bodyBytes, StandardCharsets.UTF_8).trim();

            // Basic sanity check so we don't save completely empty/non-object data
            if (!body.startsWith("{") || !body.endsWith("}")) {
                String error = "{\"error\":\"Request body must be a JSON object.\"}";
                sendResponse(exchange, 400, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
                return;
            }

            Files.write(DATA_FILE, body.getBytes(StandardCharsets.UTF_8));
            String ok = "{\"status\":\"saved\"}";
            sendResponse(exchange, 200, "application/json; charset=UTF-8", ok.getBytes(StandardCharsets.UTF_8));
            return;
        }

        // Any other HTTP method (POST, DELETE, etc.) is not supported on this route yet
        String msg = "{\"error\":\"Method not allowed. Use GET or PUT.\"}";
        sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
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
        return "application/octet-stream";
    }

    private static void sendResponse(HttpExchange exchange, int statusCode, String contentType, byte[] body)
            throws IOException {
        exchange.getResponseHeaders().set("Content-Type", contentType);
        exchange.sendResponseHeaders(statusCode, body.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(body);
        }
    }

    private static byte[] readStream(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        int bytesRead;
        while ((bytesRead = in.read(chunk)) != -1) {
            buffer.write(chunk, 0, bytesRead);
        }
        return buffer.toByteArray();
    }
}

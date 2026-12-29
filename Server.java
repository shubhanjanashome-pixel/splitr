import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;

/**
 * Splitr V3 Java Backend (zero external libraries)
 *
 * Routes:
 *   GET  /api/health -> confirms the server is alive
 *   GET  /api/data   -> loads saved groups/expenses/payments from data.json
 *   PUT  /api/data   -> validates real JSON syntax, backs up data.json.bak, and saves data.json
 *   GET  /api/backup -> downloads data.json as splitr-backup.json
 *   GET  /           -> serves index.html, style.css, app.js, manifest.json, sw.js, icon.svg
 *
 * Run from the splitr folder:
 *   javac Server.java
 *   java Server
 */
public class Server {

    private static final int PORT = readPort();
    private static final int MAX_BODY_BYTES = 1024 * 1024; // 1 MB safety limit
    private static final Path DATA_DIR = readDataDir();
    private static final Path DATA_FILE = DATA_DIR.resolve("data.json");
    private static final Path BACKUP_FILE = DATA_DIR.resolve("data.json.bak");
    private static final String DEFAULT_DATA = "{\"activeGroupId\":null,\"groups\":[]}";
    private static final String SUPABASE_URL = readEnv("SUPABASE_URL");
    private static final String SUPABASE_KEY = readEnv("SUPABASE_KEY");
    private static final boolean USE_SUPABASE = SUPABASE_URL != null && SUPABASE_KEY != null;
    private static final HttpClient HTTP_CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    private static String readEnv(String name) {
        String val = System.getenv(name);
        if (val == null || val.trim().isEmpty()) return null;
        return val.trim().replaceAll("/+$", "");
    }

    private static int readPort() {
        String envPort = System.getenv("PORT");
        if (envPort == null || envPort.trim().isEmpty()) {
            return 8080;
        }
        try {
            return Integer.parseInt(envPort.trim());
        } catch (NumberFormatException e) {
            return 8080;
        }
    }

    private static Path readDataDir() {
        String envDir = System.getenv("DATA_DIR");
        Path dir = (envDir == null || envDir.trim().isEmpty())
                ? Paths.get(".")
                : Paths.get(envDir.trim());
        try {
            Files.createDirectories(dir);
        } catch (IOException e) {
            throw new RuntimeException("Could not create data directory: " + dir, e);
        }
        return dir;
    }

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
        // Bind to 0.0.0.0 so both cloud hosts (Docker/Render/Railway) and same-Wi-Fi phones can connect
        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", PORT), 0);

        // Route 1: Health check (handy way to confirm your backend is running)
        server.createContext("/api/health", Server::handleHealth);

        // Route 2: Data API (frontend <-> backend communication)
        server.createContext("/api/data", Server::handleApiData);

        // Route 3: Backup download (downloads data.json as a file)
        server.createContext("/api/backup", Server::handleBackup);

        // Route 4: Static frontend files (HTML, CSS, JS)
        server.createContext("/", Server::handleStaticFile);

        server.setExecutor(null);
        server.start();

        System.out.println("Splitr V3 server is running at http://localhost:" + PORT);
        System.out.println("Health check: http://localhost:" + PORT + "/api/health");
        System.out.println("Backup URL:   http://localhost:" + PORT + "/api/backup");
        System.out.println("Storage mode: " + (USE_SUPABASE ? "Supabase PostgreSQL" : "Local file (" + DATA_FILE.toAbsolutePath() + ")"));
        System.out.println("Press Ctrl + C to stop the server.");
    }

    private static void handleHealth(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            String msg = "{\"error\":\"Method not allowed. Use GET.\"}";
            sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
            return;
        }

        String json = "{\"status\":\"ok\",\"app\":\"Splitr\",\"version\":\"3.0\",\"storage\":\""
                + (USE_SUPABASE ? "supabase" : "file") + "\"}";
        System.out.println("[API] GET /api/health -> 200");
        sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
    }

    private static void handleApiData(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();

        if ("GET".equalsIgnoreCase(method)) {
            try {
                String json = loadStoreJson();
                System.out.println("[API] GET /api/data -> 200 (" + (USE_SUPABASE ? "supabase" : "file") + ")");
                sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
            } catch (Exception e) {
                System.out.println("[API] GET /api/data -> 500 (" + e.getMessage() + ")");
                String error = "{\"error\":\"Failed to load data.\"}";
                sendResponse(exchange, 500, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
            }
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

            try {
                saveStoreJson(body);
                System.out.println("[API] PUT /api/data -> 200 (" + (USE_SUPABASE ? "supabase saved" : "backup updated + data.json saved") + ")");
                String ok = "{\"status\":\"saved\"}";
                sendResponse(exchange, 200, "application/json; charset=UTF-8", ok.getBytes(StandardCharsets.UTF_8));
            } catch (Exception e) {
                System.out.println("[API] PUT /api/data -> 500 (" + e.getMessage() + ")");
                String error = "{\"error\":\"Failed to save data.\"}";
                sendResponse(exchange, 500, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
            }
            return;
        }

        String msg = "{\"error\":\"Method not allowed. Use GET or PUT.\"}";
        sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
    }

    private static String loadStoreJson() throws IOException, InterruptedException {
        if (USE_SUPABASE) {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(SUPABASE_URL + "/rest/v1/splitr_store?id=eq.main&select=data"))
                    .header("apikey", SUPABASE_KEY)
                    .header("Authorization", "Bearer " + SUPABASE_KEY)
                    .GET()
                    .build();
            HttpResponse<String> resp = HTTP_CLIENT.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                throw new IOException("Supabase GET returned HTTP " + resp.statusCode());
            }
            // Extract inner "data" JSON value from [{"data":{...}}]
            String body = resp.body().trim();
            int idx = body.indexOf("\"data\"");
            if (idx < 0) return DEFAULT_DATA;
            int colon = body.indexOf(':', idx);
            if (colon < 0) return DEFAULT_DATA;
            int start = body.indexOf('{', colon);
            int end = body.lastIndexOf('}');
            if (start < 0 || end <= start) return DEFAULT_DATA;
            // Trim the outer row object's closing brace
            int rowEnd = body.lastIndexOf('}', end - 1);
            return body.substring(start, (rowEnd > start ? rowEnd : end) + 1);
        }

        if (Files.exists(DATA_FILE)) {
            byte[] bytes = Files.readAllBytes(DATA_FILE);
            String content = new String(bytes, StandardCharsets.UTF_8).trim();
            if (!content.isEmpty()) {
                return content;
            }
        }
        return DEFAULT_DATA;
    }

    private static void saveStoreJson(String jsonBody) throws IOException, InterruptedException {
        if (USE_SUPABASE) {
            String upsertPayload = "{\"id\":\"main\",\"data\":" + jsonBody + "}";
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(SUPABASE_URL + "/rest/v1/splitr_store?on_conflict=id"))
                    .header("apikey", SUPABASE_KEY)
                    .header("Authorization", "Bearer " + SUPABASE_KEY)
                    .header("Content-Type", "application/json")
                    .header("Prefer", "resolution=merge-duplicates,return=minimal")
                    .POST(HttpRequest.BodyPublishers.ofString(upsertPayload, StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> resp = HTTP_CLIENT.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                throw new IOException("Supabase POST returned HTTP " + resp.statusCode());
            }
            return;
        }

        // Keep a backup of the previous data.json before overwriting it
        if (Files.exists(DATA_FILE)) {
            Files.copy(DATA_FILE, BACKUP_FILE, StandardCopyOption.REPLACE_EXISTING);
        }
        Files.write(DATA_FILE, jsonBody.getBytes(StandardCharsets.UTF_8));
    }

    private static void handleBackup(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            String msg = "{\"error\":\"Method not allowed. Use GET.\"}";
            sendResponse(exchange, 405, "application/json; charset=UTF-8", msg.getBytes(StandardCharsets.UTF_8));
            return;
        }

        String json;
        try {
            json = loadStoreJson();
        } catch (Exception e) {
            String error = "{\"error\":\"Failed to export backup.\"}";
            sendResponse(exchange, 500, "application/json; charset=UTF-8", error.getBytes(StandardCharsets.UTF_8));
            return;
        }

        exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"splitr-backup.json\"");
        System.out.println("[API] GET /api/backup -> 200");
        sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Real JSON syntax check + Splitr schema check (zero external libraries).
     * Returns null when valid, or a short error message when invalid.
     */
    private static String validatePayload(String body) {
        if (body.isEmpty() || !body.startsWith("{") || !body.endsWith("}")) {
            return "Request body must be a JSON object.";
        }
        JsonSyntaxChecker checker = new JsonSyntaxChecker(body);
        if (!checker.isValid()) {
            return "Invalid JSON syntax.";
        }
        boolean hasV3Groups = body.contains("\"groups\"");
        boolean hasV2Shape = body.contains("\"members\"") && body.contains("\"expenses\"");
        if (!hasV3Groups && !hasV2Shape) {
            return "Data must include groups (V3) or members and expenses (V2).";
        }
        return null;
    }

    /**
     * Tiny recursive-descent JSON syntax checker.
     * Ensures objects, arrays, strings, numbers, booleans, and null are well-formed.
     */
    private static final class JsonSyntaxChecker {
        private final String input;
        private int pos = 0;

        JsonSyntaxChecker(String input) {
            this.input = input;
        }

        boolean isValid() {
            try {
                skipWhitespace();
                parseValue();
                skipWhitespace();
                return pos == input.length();
            } catch (IllegalArgumentException e) {
                return false;
            }
        }

        private void parseValue() {
            skipWhitespace();
            if (pos >= input.length()) fail();
            char ch = input.charAt(pos);
            if (ch == '{') parseObject();
            else if (ch == '[') parseArray();
            else if (ch == '"') parseString();
            else if (ch == 't') parseLiteral("true");
            else if (ch == 'f') parseLiteral("false");
            else if (ch == 'n') parseLiteral("null");
            else if (ch == '-' || isDigit(ch)) parseNumber();
            else fail();
        }

        private void parseObject() {
            expect('{');
            skipWhitespace();
            if (peek('}')) {
                pos++;
                return;
            }
            while (true) {
                skipWhitespace();
                parseString();
                skipWhitespace();
                expect(':');
                parseValue();
                skipWhitespace();
                if (peek('}')) {
                    pos++;
                    return;
                }
                expect(',');
            }
        }

        private void parseArray() {
            expect('[');
            skipWhitespace();
            if (peek(']')) {
                pos++;
                return;
            }
            while (true) {
                parseValue();
                skipWhitespace();
                if (peek(']')) {
                    pos++;
                    return;
                }
                expect(',');
            }
        }

        private void parseString() {
            expect('"');
            while (pos < input.length()) {
                char ch = input.charAt(pos++);
                if (ch == '"') return;
                if (ch == '\\') {
                    if (pos >= input.length()) fail();
                    char esc = input.charAt(pos++);
                    if ("\"\\/bfnrt".indexOf(esc) >= 0) {
                        continue;
                    }
                    if (esc == 'u') {
                        for (int i = 0; i < 4; i++) {
                            if (pos >= input.length() || !isHex(input.charAt(pos++))) fail();
                        }
                        continue;
                    }
                    fail();
                } else if (ch < 0x20) {
                    fail();
                }
            }
            fail();
        }

        private void parseNumber() {
            if (peek('-')) pos++;
            if (pos >= input.length()) fail();
            if (peek('0')) {
                pos++;
            } else if (isDigit(input.charAt(pos))) {
                while (pos < input.length() && isDigit(input.charAt(pos))) pos++;
            } else {
                fail();
            }
            if (peek('.')) {
                pos++;
                if (pos >= input.length() || !isDigit(input.charAt(pos))) fail();
                while (pos < input.length() && isDigit(input.charAt(pos))) pos++;
            }
            if (peek('e') || peek('E')) {
                pos++;
                if (peek('+') || peek('-')) pos++;
                if (pos >= input.length() || !isDigit(input.charAt(pos))) fail();
                while (pos < input.length() && isDigit(input.charAt(pos))) pos++;
            }
        }

        private void parseLiteral(String literal) {
            if (!input.startsWith(literal, pos)) fail();
            pos += literal.length();
        }

        private void skipWhitespace() {
            while (pos < input.length()) {
                char ch = input.charAt(pos);
                if (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r') pos++;
                else break;
            }
        }

        private void expect(char expected) {
            if (pos >= input.length() || input.charAt(pos) != expected) fail();
            pos++;
        }

        private boolean peek(char ch) {
            return pos < input.length() && input.charAt(pos) == ch;
        }

        private boolean isDigit(char ch) {
            return ch >= '0' && ch <= '9';
        }

        private boolean isHex(char ch) {
            return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
        }

        private void fail() {
            throw new IllegalArgumentException("Invalid JSON at position " + pos);
        }
    }

    private static void handleStaticFile(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        if (!"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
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
        if ("HEAD".equalsIgnoreCase(exchange.getRequestMethod())) {
            exchange.sendResponseHeaders(statusCode, -1);
            exchange.close();
            return;
        }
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

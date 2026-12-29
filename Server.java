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
        return val.replaceAll("\\s+", "").replaceAll("/+$", "");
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
        STATIC_FILES.put("/login", "login.html");
        STATIC_FILES.put("/login.html", "login.html");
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

        // Route 2: Auth routes (Supabase Email + Password login when Supabase is configured)
        server.createContext("/api/auth/status", Server::handleAuthStatus);
        server.createContext("/api/auth/signup", Server::handleAuthSignup);
        server.createContext("/api/auth/login", Server::handleAuthLogin);

        // Route 3: Data API (frontend <-> backend communication)
        server.createContext("/api/data", Server::handleApiData);

        // Route 4: Backup download (downloads your account's data as a file)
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

    private static void handleAuthStatus(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            sendResponse(exchange, 405, "application/json; charset=UTF-8",
                    "{\"error\":\"Method not allowed. Use GET.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }
        String json = "{\"authRequired\":" + USE_SUPABASE + "}";
        sendResponse(exchange, 200, "application/json; charset=UTF-8", json.getBytes(StandardCharsets.UTF_8));
    }

    private static void handleAuthSignup(HttpExchange exchange) throws IOException {
        handleAuthProxy(exchange, "/auth/v1/signup", true);
    }

    private static void handleAuthLogin(HttpExchange exchange) throws IOException {
        handleAuthProxy(exchange, "/auth/v1/token?grant_type=password", false);
    }

    private static void handleAuthProxy(HttpExchange exchange, String supabasePath, boolean isSignup) throws IOException {
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            sendResponse(exchange, 405, "application/json; charset=UTF-8",
                    "{\"error\":\"Method not allowed. Use POST.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }
        if (!USE_SUPABASE) {
            sendResponse(exchange, 400, "application/json; charset=UTF-8",
                    "{\"error\":\"Cloud auth is only enabled when Supabase is configured.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }

        byte[] bodyBytes = readStreamWithLimit(exchange.getRequestBody(), 16 * 1024);
        if (bodyBytes == null) {
            sendResponse(exchange, 413, "application/json; charset=UTF-8",
                    "{\"error\":\"Request too large.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }

        String body = new String(bodyBytes, StandardCharsets.UTF_8).trim();
        String email = extractJsonString(body, "email");
        String password = extractJsonString(body, "password");
        if (email == null || email.trim().isEmpty() || password == null || password.length() < 6) {
            sendResponse(exchange, 400, "application/json; charset=UTF-8",
                    "{\"error\":\"Enter a valid email and a password of at least 6 characters.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }

        String payload = "{\"email\":\"" + jsonEscape(email.trim()) + "\",\"password\":\"" + jsonEscape(password) + "\"}";
        try {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(SUPABASE_URL + supabasePath))
                    .header("apikey", SUPABASE_KEY)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> resp = HTTP_CLIENT.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            String respBody = resp.body();

            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                String msg = extractJsonString(respBody, "error_description");
                if (msg == null) msg = extractJsonString(respBody, "msg");
                if (msg == null) msg = extractJsonString(respBody, "message");
                if (msg == null) msg = isSignup ? "Could not create account." : "Invalid email or password.";
                String errJson = "{\"error\":\"" + jsonEscape(msg) + "\"}";
                sendResponse(exchange, resp.statusCode(), "application/json; charset=UTF-8", errJson.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String token = extractJsonString(respBody, "access_token");
            String userId = extractJsonString(respBody, "id");
            String respEmail = extractJsonString(respBody, "email");
            if (respEmail == null) respEmail = email.trim();

            if (token == null || token.isEmpty()) {
                // Supabase requires email confirmation before issuing a session token
                String pendingJson = "{\"needsEmailConfirm\":true,\"message\":\"Account created! Check your email to confirm, then sign in.\"}";
                sendResponse(exchange, 200, "application/json; charset=UTF-8", pendingJson.getBytes(StandardCharsets.UTF_8));
                return;
            }

            String okJson = "{\"token\":\"" + jsonEscape(token)
                    + "\",\"userId\":\"" + jsonEscape(userId != null ? userId : "")
                    + "\",\"email\":\"" + jsonEscape(respEmail) + "\"}";
            sendResponse(exchange, 200, "application/json; charset=UTF-8", okJson.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            System.out.println("[AUTH] Error calling Supabase " + supabasePath + ": " + e.getClass().getSimpleName() + " - " + e.getMessage());
            String errJson = "{\"error\":\"Auth service error: " + jsonEscape(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()) + "\"}";
            sendResponse(exchange, 500, "application/json; charset=UTF-8", errJson.getBytes(StandardCharsets.UTF_8));
        }
    }

    /**
     * When Supabase is active, validates the caller's Bearer token with Supabase
     * and returns their verified userId (used as the row id in splitr_store).
     * Returns null if unauthorized.
     */
    private static String verifyAuthUserId(HttpExchange exchange) {
        if (!USE_SUPABASE) return "main";

        String authHeader = exchange.getRequestHeaders().getFirst("Authorization");
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return null;
        }
        String token = authHeader.substring("Bearer ".length()).trim();
        if (token.isEmpty()) return null;

        try {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(SUPABASE_URL + "/auth/v1/user"))
                    .header("apikey", SUPABASE_KEY)
                    .header("Authorization", "Bearer " + token)
                    .GET()
                    .build();
            HttpResponse<String> resp = HTTP_CLIENT.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                return null;
            }
            return extractJsonString(resp.body(), "id");
        } catch (Exception e) {
            return null;
        }
    }

    private static String extractJsonString(String json, String key) {
        if (json == null) return null;
        String needle = "\"" + key + "\"";
        int idx = json.indexOf(needle);
        if (idx < 0) return null;
        int colon = json.indexOf(':', idx + needle.length());
        if (colon < 0) return null;
        int p = colon + 1;
        while (p < json.length() && Character.isWhitespace(json.charAt(p))) p++;
        if (p >= json.length() || json.charAt(p) != '"') return null;
        p++; // skip opening quote
        StringBuilder sb = new StringBuilder();
        while (p < json.length()) {
            char ch = json.charAt(p++);
            if (ch == '"') return sb.toString();
            if (ch == '\\' && p < json.length()) {
                char esc = json.charAt(p++);
                if (esc == 'n') sb.append('\n');
                else if (esc == 'r') sb.append('\r');
                else if (esc == 't') sb.append('\t');
                else sb.append(esc);
            } else {
                sb.append(ch);
            }
        }
        return null;
    }

    private static String jsonEscape(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
    }

    private static void handleApiData(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        String ownerId = verifyAuthUserId(exchange);
        if (ownerId == null) {
            sendResponse(exchange, 401, "application/json; charset=UTF-8",
                    "{\"error\":\"Please sign in to access your data.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }

        if ("GET".equalsIgnoreCase(method)) {
            try {
                String json = loadStoreJson(ownerId);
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
                saveStoreJson(ownerId, body);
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

    private static String loadStoreJson(String ownerId) throws IOException, InterruptedException {
        if (USE_SUPABASE) {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(SUPABASE_URL + "/rest/v1/splitr_store?id=eq." + ownerId + "&select=data"))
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

    private static void saveStoreJson(String ownerId, String jsonBody) throws IOException, InterruptedException {
        if (USE_SUPABASE) {
            String upsertPayload = "{\"id\":\"" + jsonEscape(ownerId) + "\",\"data\":" + jsonBody + "}";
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

        String ownerId = verifyAuthUserId(exchange);
        if (ownerId == null) {
            sendResponse(exchange, 401, "application/json; charset=UTF-8",
                    "{\"error\":\"Please sign in to export a backup.\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }

        String json;
        try {
            json = loadStoreJson(ownerId);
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

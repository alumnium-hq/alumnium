package ai.alumnium.client;

import ai.alumnium.Model;
import ai.alumnium.cli.Cli;
import ai.alumnium.cli.CliException;
import ai.alumnium.result.DoStep;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.ConnectException;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Thin HTTP client that talks to the alumnium server.
 *
 * <p>Transport details:
 *
 * <ul>
 *   <li>Uses {@link java.net.http.HttpClient} on a virtual-thread executor.
 *   <li>Serialises/deserialises JSON with Jackson.
 * </ul>
 */
public final class HttpClient implements AutoCloseable {

  public static final String DEFAULT_SERVER_HOST = "127.0.0.1";

  /** Same default port as the TypeScript {@code server} CLI command. */
  public static final int DEFAULT_SERVER_PORT = 8013;

  /** Default base URL when none is passed (matches TS server defaults). */
  public static final String DEFAULT_BASE_URL =
      "http://" + DEFAULT_SERVER_HOST + ":" + DEFAULT_SERVER_PORT;

  private static final Logger LOG = LoggerFactory.getLogger(HttpClient.class);
  private static final ObjectMapper MAPPER = new ObjectMapper();
  private static final TypeReference<Map<String, Object>> MAP_OF_OBJECT =
      new TypeReference<Map<String, Object>>() {};

  private final java.net.http.HttpClient http;
  private final String baseUrl;
  private final Model model;
  private final AtomicReference<String> sessionId = new AtomicReference<>();
  private volatile String managedPidName;
  private Thread shutdownHook;

  /**
   * @param url server base URL; null or blank auto-starts a managed server (requires an {@code
   *     alumnium-cli-*} JAR on the classpath); explicit values without a scheme get {@code http://}
   * @param model {@link Model} to be used by the session; {@code null} lets the server pick a
   *     default
   * @param platform driver platform string (e.g. {@code "web-selenium"})
   * @param toolSchemas JSON-serialisable tool schemas (maps or annotated POJOs)
   * @param planner enable the planner agent
   * @param excludeAttributes accessibility-tree attributes to drop before serialising
   */
  public HttpClient(
      String url,
      Model model,
      String platform,
      List<?> toolSchemas,
      boolean planner,
      Set<String> excludeAttributes) {
    this(url, model, platform, toolSchemas, planner, excludeAttributes, null);
  }

  public HttpClient(
      String url,
      Model model,
      String platform,
      List<?> toolSchemas,
      boolean planner,
      Set<String> excludeAttributes,
      String knowledge) {
    this.http =
        java.net.http.HttpClient.newBuilder()
            .executor(Executors.newVirtualThreadPerTaskExecutor())
            .connectTimeout(Duration.ofSeconds(30))
            .build();
    this.baseUrl = resolveUrl(url);

    Map<String, Object> body = new LinkedHashMap<>();
    if (model != null) {
      body.put("provider", model.provider().value());
      body.put("name", model.name());
    }
    body.put("tools", toolSchemas == null ? List.of() : toolSchemas);
    body.put("platform", platform);
    body.put("planner", planner);
    body.put(
        "exclude_attributes",
        excludeAttributes == null ? List.of() : List.copyOf(excludeAttributes));
    if (knowledge != null && !knowledge.isBlank()) {
      body.put("knowledge", knowledge);
    }

    JsonNode resp = postJson("/v1/sessions", body, Duration.ofSeconds(30));
    this.model = Model.fromString(resp.path("model").asText(null));
    sessionId.set(resp.path("session_id").asText(null));
  }

  public String baseUrl() {
    return baseUrl;
  }

  public Model model() {
    return model;
  }

  public String sessionId() {
    return sessionId.get();
  }

  @Override
  public void close() {
    quit();
  }

  public void quit() {
    String id = sessionId.getAndSet(null);
    if (id != null) {
      delete("/v1/sessions/" + id, Duration.ofSeconds(30));
    }
    stopManagedServer();
  }

  // region Plans / steps / statements

  public record PlanResult(String explanation, List<String> steps) {}

  public PlanResult planActions(String goal, String accessibilityTree) {
    return planActions(goal, accessibilityTree, "unknown");
  }

  public PlanResult planActions(String goal, String accessibilityTree, String app) {
    return planActions(goal, accessibilityTree, app, null);
  }

  public PlanResult planActions(
      String goal, String accessibilityTree, String app, String screenshot) {
    return planActions(goal, accessibilityTree, app, screenshot, Map.of(), true);
  }

  public PlanResult planActions(
      String goal,
      String accessibilityTree,
      String app,
      String screenshot,
      Map<String, String> params,
      boolean cache) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("goal", goal);
    body.put("accessibility_tree", accessibilityTree);
    body.put("app", app);
    if (screenshot != null) {
      body.put("screenshot", screenshot);
    }
    if (!params.isEmpty()) {
      body.put("params", params);
    }
    if (!cache) {
      body.put("cache", false);
    }
    JsonNode data =
        postJson("/v1/sessions/" + requireSession() + "/plans", body, Duration.ofSeconds(120));
    return new PlanResult(data.path("explanation").asText(""), toStringList(data.path("steps")));
  }

  public record ActionResult(String explanation, List<DoStep> actions) {}

  public ActionResult executeAction(String goal, String step, String accessibilityTree) {
    return executeAction(goal, step, accessibilityTree, "unknown");
  }

  public ActionResult executeAction(
      String goal, String step, String accessibilityTree, String app) {
    return executeAction(goal, step, accessibilityTree, app, null);
  }

  public ActionResult executeAction(
      String goal, String step, String accessibilityTree, String app, String screenshot) {
    return executeAction(goal, step, accessibilityTree, app, screenshot, Map.of(), true);
  }

  public ActionResult executeAction(
      String goal,
      String step,
      String accessibilityTree,
      String app,
      String screenshot,
      Map<String, String> params,
      boolean cache) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("goal", goal);
    body.put("step", step);
    body.put("accessibility_tree", accessibilityTree);
    body.put("app", app);
    if (screenshot != null) {
      body.put("screenshot", screenshot);
    }
    if (!params.isEmpty()) {
      body.put("params", params);
    }
    if (!cache) {
      body.put("cache", false);
    }
    JsonNode data =
        postJson("/v1/sessions/" + requireSession() + "/steps", body, Duration.ofSeconds(120));
    return new ActionResult(
        data.path("explanation").asText(""),
        MAPPER.convertValue(data.path("actions"), new TypeReference<List<DoStep>>() {}));
  }

  public record RetrieveResult(String explanation, Data result) {}

  public RetrieveResult retrieve(
      String statement,
      String accessibilityTree,
      String title,
      String url,
      String screenshot,
      String app) {
    return retrieve(statement, accessibilityTree, title, url, screenshot, app, Map.of(), true);
  }

  public RetrieveResult retrieve(
      String statement,
      String accessibilityTree,
      String title,
      String url,
      String screenshot,
      String app,
      Map<String, String> params,
      boolean cache) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("statement", statement);
    body.put("accessibility_tree", accessibilityTree);
    body.put("title", title);
    body.put("url", url);
    body.put("screenshot", screenshot);
    body.put("app", app == null ? "unknown" : app);
    if (!params.isEmpty()) {
      body.put("params", params);
    }
    if (!cache) {
      body.put("cache", false);
    }
    JsonNode data =
        postJson("/v1/sessions/" + requireSession() + "/statements", body, Duration.ofSeconds(120));
    Object rawResult = MAPPER.convertValue(data.path("result"), Object.class);
    return new RetrieveResult(data.path("explanation").asText(""), Data.looselyTypecast(rawResult));
  }

  public FindElementResult findArea(String description, String accessibilityTree, String app) {
    JsonNode data =
        postJson(
            "/v1/sessions/" + requireSession() + "/areas",
            Map.of(
                "description",
                description,
                "accessibility_tree",
                accessibilityTree,
                "app",
                app == null ? "unknown" : app),
            Duration.ofSeconds(60));
    return new FindElementResult(data.path("id").asInt(), data.path("explanation").asText(""));
  }

  public FindElementResult findElement(String description, String accessibilityTree, String app) {
    return findElement(description, accessibilityTree, app, true);
  }

  public FindElementResult findElement(
      String description, String accessibilityTree, String app, boolean cache) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("description", description);
    body.put("accessibility_tree", accessibilityTree);
    body.put("app", app == null ? "unknown" : app);
    if (!cache) {
      body.put("cache", false);
    }
    JsonNode data =
        postJson("/v1/sessions/" + requireSession() + "/elements", body, Duration.ofSeconds(60));
    JsonNode elements = data.path("elements");
    if (!elements.isArray() || elements.isEmpty()) {
      throw new IllegalStateException(
          "Server returned no elements for description: " + description);
    }
    JsonNode first = elements.get(0);
    return new FindElementResult(first.path("id").asInt(), first.path("explanation").asText(null));
  }

  public String analyzeChanges(
      String beforeTree, String beforeUrl, String afterTree, String afterUrl, String app) {
    return analyzeChanges(beforeTree, beforeUrl, afterTree, afterUrl, app, true);
  }

  public String analyzeChanges(
      String beforeTree,
      String beforeUrl,
      String afterTree,
      String afterUrl,
      String app,
      boolean cache) {
    return analyzeChanges(beforeTree, beforeUrl, afterTree, afterUrl, null, null, app, cache);
  }

  public String analyzeChanges(
      String beforeTree,
      String beforeUrl,
      String afterTree,
      String afterUrl,
      String beforeScreenshot,
      String afterScreenshot,
      String app,
      boolean cache) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("before", changeState(beforeTree, beforeUrl, beforeScreenshot));
    body.put("after", changeState(afterTree, afterUrl, afterScreenshot));
    body.put("app", app == null ? "unknown" : app);
    if (!cache) {
      body.put("cache", false);
    }
    JsonNode data =
        postJson("/v1/sessions/" + requireSession() + "/changes", body, Duration.ofSeconds(120));
    return data.path("result").asText("");
  }

  private static Map<String, Object> changeState(String tree, String url, String screenshot) {
    Map<String, Object> state = new LinkedHashMap<>();
    state.put("accessibility_tree", tree);
    state.put("url", url);
    if (screenshot != null) {
      state.put("screenshot", screenshot);
    }
    return state;
  }

  /** Teaches the actions that achieve the goal of {@code do}. */
  public Map<String, Object> addLesson(
      String goal, List<String> actions, String app, String layer) {
    return postLesson("do", goal, actions, app, layer);
  }

  /** Teaches a hint for a {@code get}, {@code check}, {@code find} or {@code area} instruction. */
  public Map<String, Object> addLesson(
      String kind, String instruction, String hint, String app, String layer) {
    return postLesson(kind, instruction, hint, app, layer);
  }

  private Map<String, Object> postLesson(
      String kind, String instruction, Object value, String app, String layer) {
    JsonNode data =
        postJson(
            "/v1/sessions/" + requireSession() + "/lessons",
            Map.of(
                "kind",
                kind,
                "instruction",
                instruction,
                "value",
                value,
                "app",
                app,
                "layer",
                layer),
            Duration.ofSeconds(30));
    return MAPPER.convertValue(data, MAP_OF_OBJECT);
  }

  public boolean forgetLesson(String kind, String instruction, String layer) {
    return forgetLesson(kind, instruction, null, layer);
  }

  /**
   * @param app App the lesson is for, {@code null} for the app of the session.
   */
  public boolean forgetLesson(String kind, String instruction, String app, String layer) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("kind", kind);
    body.put("instruction", instruction);
    body.put("layer", layer);
    if (app != null) body.put("app", app);
    JsonNode data =
        postJson(
            "/v1/sessions/" + requireSession() + "/lessons/forget", body, Duration.ofSeconds(30));
    return data.path("forgotten").asBoolean(false);
  }

  public void purgeLayer(String layer) {
    purgeLayer(null, layer);
  }

  /**
   * @param app App the layer is for, {@code null} for the app of the session.
   */
  public void purgeLayer(String app, String layer) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("layer", layer);
    if (app != null) body.put("app", app);
    postJson("/v1/sessions/" + requireSession() + "/lessons/purge", body, Duration.ofSeconds(30));
  }

  public Map<String, Object> stats() {
    JsonNode data = getJson("/v1/sessions/" + requireSession() + "/stats", Duration.ofSeconds(30));
    return MAPPER.convertValue(data, MAP_OF_OBJECT);
  }

  public void saveCache() {
    postJson("/v1/sessions/" + requireSession() + "/caches", Map.of(), Duration.ofSeconds(30));
  }

  public void discardCache() {
    delete("/v1/sessions/" + requireSession() + "/caches", Duration.ofSeconds(30));
  }

  /** GET /v1/health. Returns {@code true} if the server reports ready. */
  public boolean health() {
    try {
      HttpResponse<String> resp =
          send(
              HttpRequest.newBuilder(URI.create(baseUrl + "/v1/health"))
                  .timeout(Duration.ofSeconds(5))
                  .GET()
                  .build());
      return resp.statusCode() >= 200 && resp.statusCode() < 300;
    } catch (IOException e) {
      return false;
    }
  }

  private String requireSession() {
    String id = sessionId.get();
    if (id == null) {
      throw new IllegalStateException("Session has been closed");
    }
    return id;
  }

  /**
   * When a URL is provided, normalises and returns it. Otherwise, attempts to start a managed
   * alumnium server on a free port. If no CLI binary is on the classpath, falls back to {@link
   * #DEFAULT_BASE_URL}. Mirrors Python's {@code HttpClient._resolve_url()}.
   */
  private String resolveUrl(String url) {
    if (url != null && !url.isBlank()) {
      return normalizeBaseUrl(url);
    }

    try {
      int port = pickUnusedPort();
      String pidName = buildServerPidName();

      LOG.info("Starting managed alumnium server on port {} (pid name: {})", port, pidName);

      Cli.runServer(
              Map.of(
                  "host",
                  DEFAULT_SERVER_HOST,
                  "port",
                  port,
                  "daemon",
                  true,
                  "daemon_pid",
                  pidName,
                  "daemon_force",
                  true,
                  "daemon_wait",
                  true))
          .check();

      this.managedPidName = pidName;
      this.shutdownHook = new Thread(this::stopManagedServer, "alumnium-server-shutdown");
      Runtime.getRuntime().addShutdownHook(this.shutdownHook);

      String managedUrl = "http://" + DEFAULT_SERVER_HOST + ":" + port;
      LOG.debug("Started managed local server: {} ({})", managedUrl, pidName);
      return managedUrl;
    } catch (IllegalStateException e) {
      LOG.info(
          "CLI binary not available, falling back to default URL {}: {}",
          DEFAULT_BASE_URL,
          e.getMessage());
      return DEFAULT_BASE_URL;
    }
  }

  private void stopManagedServer() {
    String pidName = this.managedPidName;
    if (pidName == null) {
      return;
    }
    this.managedPidName = null;
    try {
      Cli.run("server", "--daemon-kill", "--daemon-pid", pidName, "--daemon-force");
      LOG.debug("Stopped managed local server ({})", pidName);
    } catch (CliException e) {
      LOG.warn("Failed to stop managed server ({}): {}", pidName, e.getMessage());
    }
    if (shutdownHook != null) {
      try {
        Runtime.getRuntime().removeShutdownHook(shutdownHook);
      } catch (IllegalStateException ignored) {
        // JVM already shutting down
      }
      shutdownHook = null;
    }
  }

  private static int pickUnusedPort() {
    try (ServerSocket s = new ServerSocket(0)) {
      return s.getLocalPort();
    } catch (IOException e) {
      throw new RuntimeException("Failed to find a free port", e);
    }
  }

  private static String buildServerPidName() {
    String randomId = Long.toHexString(ThreadLocalRandom.current().nextLong()).substring(0, 7);
    return "server-" + ProcessHandle.current().pid() + "-" + randomId + ".pid";
  }

  private static String normalizeBaseUrl(String url) {
    if (url == null || url.isBlank()) {
      return DEFAULT_BASE_URL;
    }
    String t = url.trim();
    if (t.isEmpty()) {
      return DEFAULT_BASE_URL;
    }
    if (!t.contains("://")) {
      t = "http://" + t;
    }
    return t.replaceAll("/+$", "");
  }

  private JsonNode postJson(String path, Object body, Duration timeout) {
    try {
      String payload = MAPPER.writeValueAsString(body);
      HttpRequest req =
          HttpRequest.newBuilder(URI.create(baseUrl + path))
              .timeout(timeout)
              .header("Content-Type", "application/json")
              .header("Accept", "application/json")
              .POST(HttpRequest.BodyPublishers.ofString(payload))
              .build();
      return parseResponse(send(req));
    } catch (IOException e) {
      throw ioToConnectionError(e);
    }
  }

  private JsonNode getJson(String path, Duration timeout) {
    try {
      HttpRequest req =
          HttpRequest.newBuilder(URI.create(baseUrl + path))
              .timeout(timeout)
              .header("Accept", "application/json")
              .GET()
              .build();
      return parseResponse(send(req));
    } catch (IOException e) {
      throw ioToConnectionError(e);
    }
  }

  private void delete(String path, Duration timeout) {
    try {
      HttpRequest req =
          HttpRequest.newBuilder(URI.create(baseUrl + path)).timeout(timeout).DELETE().build();
      HttpResponse<String> resp = send(req);
      raiseForStatus(resp);
    } catch (IOException e) {
      throw ioToConnectionError(e);
    }
  }

  private HttpResponse<String> send(HttpRequest req) throws IOException {
    try {
      return http.send(req, HttpResponse.BodyHandlers.ofString());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IOException("Interrupted during HTTP " + req.method() + " " + req.uri(), e);
    }
  }

  private JsonNode parseResponse(HttpResponse<String> resp) throws IOException {
    raiseForStatus(resp);
    String body = resp.body();
    if (body == null || body.isEmpty()) {
      return MAPPER.nullNode();
    }
    return MAPPER.readTree(body);
  }

  private void raiseForStatus(HttpResponse<String> resp) {
    int code = resp.statusCode();
    if (code >= 200 && code < 300) return;
    String body = resp.body();
    throw new HttpResponseException(
        code,
        "HTTP "
            + code
            + " from "
            + resp.request().method()
            + " "
            + resp.request().uri()
            + ": "
            + (body == null ? "<no body>" : body));
  }

  private RuntimeException ioToConnectionError(IOException e) {
    if (e instanceof ConnectException ce) {
      return new ConnectionClosedException(ce.getMessage(), ce);
    }
    return new ConnectionClosedException(e.getMessage(), e);
  }

  private static List<String> toStringList(JsonNode node) {
    if (node == null || !node.isArray()) return List.of();
    return MAPPER.convertValue(node, new TypeReference<List<String>>() {});
  }

  /** Thrown when the server returned a non-2xx status. */
  public static final class HttpResponseException extends RuntimeException {
    private final int statusCode;

    public HttpResponseException(int statusCode, String message) {
      super(message);
      this.statusCode = statusCode;
    }

    public int statusCode() {
      return statusCode;
    }
  }

  /** Thrown when the HTTP transport could not reach the server. */
  public static final class ConnectionClosedException extends RuntimeException {
    public ConnectionClosedException(String message, Throwable cause) {
      super(message, cause);
    }
  }
}

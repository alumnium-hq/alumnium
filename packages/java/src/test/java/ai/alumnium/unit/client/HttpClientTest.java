package ai.alumnium.unit.client;

import static org.assertj.core.api.Assertions.assertThat;

import ai.alumnium.Knowledge;
import ai.alumnium.client.FindElementResult;
import ai.alumnium.client.HttpClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class HttpClientTest {

  private static final ObjectMapper MAPPER = new ObjectMapper();

  private final AtomicReference<JsonNode> elementsBody = new AtomicReference<>();
  private final AtomicReference<JsonNode> changesBody = new AtomicReference<>();
  private final AtomicReference<JsonNode> lessonsBody = new AtomicReference<>();
  private final AtomicReference<JsonNode> forgetBody = new AtomicReference<>();
  private final AtomicReference<JsonNode> purgeBody = new AtomicReference<>();
  private final AtomicReference<JsonNode> sessionsBody = new AtomicReference<>();
  private HttpServer server;
  private HttpClient client;

  @BeforeEach
  void startServer() throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/v1/sessions",
        exchange -> {
          String path = exchange.getRequestURI().getPath();
          if (path.equals("/v1/sessions")) {
            sessionsBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"session_id\":\"session\",\"model\":\"openai/gpt\"}");
          } else if (path.equals("/v1/sessions/session/elements")) {
            elementsBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"elements\":[{\"id\":1,\"explanation\":\"button\"}]}");
          } else if (path.equals("/v1/sessions/session/changes")) {
            changesBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"result\":\"The map moved\"}");
          } else if (path.equals("/v1/sessions/session/lessons/forget")) {
            forgetBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"forgotten\":true}");
          } else if (path.equals("/v1/sessions/session/lessons/purge")) {
            purgeBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"success\":true}");
          } else if (path.equals("/v1/sessions/session/lessons")) {
            lessonsBody.set(MAPPER.readTree(exchange.getRequestBody()));
            respond(exchange, "{\"success\":true}");
          } else {
            respond(exchange, "{}");
          }
        });
    server.start();
    client =
        new HttpClient(
            "http://127.0.0.1:" + server.getAddress().getPort(),
            null,
            "web-selenium",
            List.of(),
            true,
            Set.of());
  }

  @AfterEach
  void stopServer() {
    client.close();
    server.stop(0);
  }

  @Test
  void findElementOmitsCacheByDefault() {
    FindElementResult result = client.findElement("login button", "<tree/>", "app");

    assertThat(result.id()).isEqualTo(1);
    assertThat(elementsBody.get().has("cache")).isFalse();
    assertThat(elementsBody.get().path("description").asText()).isEqualTo("login button");
  }

  @Test
  void findElementSendsCacheFalse() {
    FindElementResult result = client.findElement("login button", "<tree/>", "app", false);

    assertThat(result.id()).isEqualTo(1);
    assertThat(elementsBody.get().path("cache").isBoolean()).isTrue();
    assertThat(elementsBody.get().path("cache").asBoolean()).isFalse();
  }

  @Test
  void analyzeChangesOmitsScreenshotsByDefault() {
    String result = client.analyzeChanges("<a/>", "http://a", "<b/>", "http://b", "app");

    assertThat(result).isEqualTo("The map moved");
    assertThat(changesBody.get().path("before").has("screenshot")).isFalse();
    assertThat(changesBody.get().path("after").has("screenshot")).isFalse();
  }

  @Test
  void analyzeChangesSendsScreenshots() {
    client.analyzeChanges("<a/>", "http://a", "<b/>", "http://b", "before", "after", "app", true);

    assertThat(changesBody.get().path("before").path("screenshot").asText()).isEqualTo("before");
    assertThat(changesBody.get().path("after").path("screenshot").asText()).isEqualTo("after");
    assertThat(changesBody.get().path("after").path("url").asText()).isEqualTo("http://b");
  }

  @Test
  void addLessonPostsHint() {
    client.addLesson("get", "total", "use the 'Total' row", "example-com", "product");

    assertThat(lessonsBody.get().path("kind").asText()).isEqualTo("get");
    assertThat(lessonsBody.get().path("instruction").asText()).isEqualTo("total");
    assertThat(lessonsBody.get().path("value").asText()).isEqualTo("use the 'Total' row");
    assertThat(lessonsBody.get().path("app").asText()).isEqualTo("example-com");
  }

  @Test
  void omitsKnowledgeByDefault() {
    assertThat(sessionsBody.get().has("knowledge")).isFalse();
  }

  @Test
  void sendsKnowledgeScope() {
    new HttpClient(
            "http://127.0.0.1:" + server.getAddress().getPort(),
            null,
            "web-selenium",
            List.of(),
            true,
            Set.of(),
            "shop")
        .close();

    assertThat(sessionsBody.get().path("knowledge").asText()).isEqualTo("shop");
  }

  @Test
  void addLessonSendsLayer() {
    client.addLesson("find", "login", "button 'Sign in'", "example-com", "android");

    assertThat(lessonsBody.get().path("layer").asText()).isEqualTo("android");
  }

  @Test
  void addLessonPostsActions() {
    client.addLesson("log in", List.of("click 'Login'"), "example-com", "product");

    assertThat(lessonsBody.get().path("kind").asText()).isEqualTo("do");
    assertThat(lessonsBody.get().path("instruction").asText()).isEqualTo("log in");
    assertThat(lessonsBody.get().path("value").get(0).asText()).isEqualTo("click 'Login'");
  }

  @Test
  void forgetLessonPostsLesson() {
    assertThat(client.forgetLesson("find", "login", "web")).isTrue();

    assertThat(forgetBody.get().path("kind").asText()).isEqualTo("find");
    assertThat(forgetBody.get().path("instruction").asText()).isEqualTo("login");
    assertThat(forgetBody.get().path("layer").asText()).isEqualTo("web");
    assertThat(forgetBody.get().has("app")).isFalse();
  }

  @Test
  void forgetLessonSendsApp() {
    client.forgetLesson("do", "log in", "todo.example.com", "product");

    assertThat(forgetBody.get().path("app").asText()).isEqualTo("todo.example.com");
  }

  @Test
  void purgeLayerSendsApp() {
    client.purgeLayer("todo.example.com", "ios");

    assertThat(purgeBody.get().path("app").asText()).isEqualTo("todo.example.com");
    assertThat(purgeBody.get().path("layer").asText()).isEqualTo("ios");
  }

  @Test
  void knowledgeTeachesForTheNamedApp() {
    // The named app replaces the driver's, so no driver is needed.
    Knowledge todo = new Knowledge(client, null).app("todo.example.com");

    todo.on("ios").find("login", "button 'Sign in'");
    todo.forget("do", "log in");

    assertThat(lessonsBody.get().path("app").asText()).isEqualTo("todo.example.com");
    assertThat(lessonsBody.get().path("layer").asText()).isEqualTo("ios");
    assertThat(forgetBody.get().path("app").asText()).isEqualTo("todo.example.com");
    assertThat(forgetBody.get().path("layer").asText()).isEqualTo("product");
  }

  private static void respond(HttpExchange exchange, String body) throws IOException {
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(200, bytes.length);
    exchange.getResponseBody().write(bytes);
    exchange.close();
  }
}

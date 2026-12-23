---
layout: post
title: "[Android] 앱 안에 MCP 서버를 띄워 AI 에이전트로 자동로그인·API 모킹 테스트하기"
description: "Android debug 빌드에 Ktor CIO와 공식 Kotlin MCP SDK로 In-App MCP 서버를 내장하고, Codex·Claude Code·AGY에서 자동로그인과 OkHttp API 모킹, 401 세션 만료를 실시간 검증한 기록입니다."
date: 2026-12-23T20:35:00+09:00
categories:
  - Android
related_posts:
  - /posts/android-apksim-multi-instance-benchmark/
  - /posts/android-cli-agent-workflow/
tags:
  - Android
  - MCP
  - AI Agent
  - Ktor
  - OkHttp
  - Compose
  - Testing
---

AI 코딩 에이전트로 Android 화면을 고치고 에뮬레이터에서 확인하는 흐름은 이제 꽤 익숙해졌습니다. `android` CLI나 외부 모바일 MCP 서버를 붙이면 에이전트가 화면 트리를 읽고 버튼을 탭하거나 스크린샷을 찍어 확인하는 일까지 혼자 처리합니다.

그런데 막상 실무에 가까운 시나리오를 검증하려고 하면 금방 벽에 부딪힙니다.

예를 들어 VIP 등급 계정에 `vip_banner_v2` Feature Flag가 켜진 상태에서 `/api/v1/orders` API가 `500` 에러를 뱉거나, 응답이 2.5초 지연된 뒤 `401 Unauthorized`로 세션이 만료되는 상황을 확인해야 한다고 해보죠. 외부 UI 자동화 도구만으로는 매번 로그인 화면에 이메일과 비밀번호를 타이핑해야 하고, 서버가 마침 500 에러나 401 응답을 내려주길 기다릴 수도 없습니다. 결국 개발자가 사내 디버그 메뉴를 손으로 누르거나, 임시 목 코드를 끼워 넣었다가 다시 지우는 수작업으로 돌아가게 됩니다.

이 작업을 반대로 뒤집어봤습니다. 에이전트가 앱 바깥에서 화면만 두드리는 대신, **Android `debug` 빌드 안에 경량 MCP 서버를 직접 띄워 자동로그인, OkHttp API 모킹, Feature Flag, 내부 상태 조회를 툴로 열어주면** 어떨까요?

오늘은 Jetpack Compose 샘플 앱(`ShopMcpSample`)의 `debug` 소스셋에 **Ktor CIO + 공식 Kotlin MCP SDK** 기반 In-App MCP 서버를 넣고, Codex CLI·Claude Code·AGY에서 앱 내부 기능을 직접 제어해 검증한 과정과 실제 실행 영상을 설명해보겠습니다.

## 외부 UI 제어 MCP만으로는 왜 막힐까?

모바일 테스트에서 MCP를 붙이는 방식은 크게 두 갈래로 나뉩니다. 하나는 `mobile-mcp`, `Appium MCP`, `Maestro MCP`처럼 **앱 바깥**에서 ADB나 접근성 트리로 화면을 조작하는 방식이고, 다른 하나는 **앱 안쪽**에 디버그 전용 MCP 서버를 넣어 내부 상태와 네트워크 인터셉터를 직접 다루는 방식입니다.

| 구분 | 외부 UI 제어 MCP (`mobile-mcp`, `Maestro` 등) | In-App MCP (`debug` 빌드 내장) |
| --- | --- | --- |
| 주된 역할 | 실제 사용자처럼 탭, 스크롤, 화면 캡처 | 로그인 세션 주입, API 응답 모킹, Feature Flag 토글, 내부 상태 조회 |
| 전제 조건 준비 | 로그인·온보딩 화면을 매번 UI로 통과해야 함 | `auth_auto_login("vip")` 한 번으로 10ms 내 상태 세팅 |
| 장애·엣지케이스 재현 | 백엔드 상태나 외부 프록시에 의존 | OkHttp 인터셉터에 `500`, `401`, `delayMs`를 런타임 주입 |
| 검증 범위 | 화면에 그려진 텍스트와 레이아웃 | 화면에 보이지 않는 `StateFlow`, 최근 네트워크 로그, Mock 적용 여부까지 JSON으로 확인 |

둘 중 하나만 고르는 문제가 아닙니다. 전제 조건 세팅과 장애 주입, 내부 상태 확인은 In-App MCP가 맡고, 실제 사용자가 보는 레이아웃과 터치 동작은 `android screen`이나 외부 UI 도구가 확인하도록 나누면 테스트 속도와 안정성이 같이 올라갑니다.

전체 연결 흐름은 단순합니다. Android 앱의 `debug` 빌드만 로컬 루프백(`127.0.0.1:8787`)으로 MCP 서버를 열고, 호스트 Mac에서 `adb forward tcp:8787 tcp:8787`로 포트를 이어줍니다.

```text
[Codex / Claude Code / AGY]
        │  HTTP POST http://127.0.0.1:8787/mcp (Stateless Streamable HTTP)
        ▼
  adb forward tcp:8787 tcp:8787
        │
        ▼
[Android Debug APK — 127.0.0.1:8787]
  ├── Ktor CIO + kotlin-sdk-server (McpDebugBridge)
  ├── AuthSessionStore      ◀── auth_auto_login / auth_logout
  ├── FeatureFlagStore      ◀── feature_flag_set
  ├── AgentMockInterceptor  ◀── api_set_mock / api_clear_mocks (OkHttp)
  └── AppContainer State    ◀── app_navigate / app_get_state
```

## Android 앱 안에 MCP 서버를 어떻게 넣었나

샘플 앱은 로그인(`LoginScreen`), 상품 홈(`HomeScreen`), 주문 내역(`OrderScreen`) 3개 화면으로 구성했습니다. 중요한 원칙은 하나입니다. **MCP 서버 코드와 Ktor 의존성은 `release` 빌드가 절대 알지 못하게 물리적으로 떼어내는 것**이죠.

`app/build.gradle.kts`에서 MCP와 Ktor 서버 의존성은 전부 `debugImplementation`으로만 선언합니다. 이번 샘플은 Kotlin `2.3.20`, AGP `9.0.1`, `minSdk = 26` 환경에서 Kotlin 2.3 메타데이터와 호환되는 `kotlin-sdk-server:0.14.0`과 `ktor-server-cio:3.4.3`을 묶었습니다.

```kotlin
dependencies {
  implementation(libs.okhttp)
  implementation(libs.kotlinx.serialization.json)

  // Debug-only In-App MCP Server (never packaged into release APK)
  debugImplementation(libs.mcp.kotlin.sdk.server)
  debugImplementation(libs.ktor.server.cio)
  debugImplementation(libs.ktor.server.sse)
}
```

공통 소스셋(`src/main`)에는 얇은 인터페이스(`DebugBridge`)와 아무 일도 하지 않는 `NoOpDebugBridge`만 둡니다. 실제 구현체 분기는 `src/debug`와 `src/release`에 같은 이름의 `DebugBridgeFactory`를 각각 두는 방식으로 처리했습니다.

```kotlin
// app/src/main/kotlin/dev/kezlab/shopmcp/debug/DebugBridge.kt
interface DebugBridge {
  val hudState: StateFlow<DebugHudState>
  fun networkInterceptor(): Interceptor?
  fun start(container: AppContainer)
  fun stop()
}

// app/src/release/kotlin/dev/kezlab/shopmcp/debug/DebugBridgeFactory.kt
object DebugBridgeFactory {
  fun create(): DebugBridge = NoOpDebugBridge()
}

// app/src/debug/kotlin/dev/kezlab/shopmcp/debug/DebugBridgeFactory.kt
object DebugBridgeFactory {
  fun create(): DebugBridge = McpDebugBridge()
}
```

`ShopMcpApplication.onCreate()`는 `DebugBridgeFactory.create()`를 호출해 `AppContainer`에 넘기기만 합니다. `release` 빌드에서는 `OkHttpClient`에도 인터셉터가 붙지 않고, 서버 포트도 열리지 않으며, 화면 상단 디버그 HUD도 렌더링되지 않습니다.

## 띄우자마자 마주친 두 가지 함정

초기 코드를 컴파일해 Pixel 9 에뮬레이터에 올렸을 때 빌드는 한 번에 통과했지만, 앱을 실행하자마자 두 가지 문제를 바로 마주쳤습니다.

### 1. Ktor `SSE` 플러그인 중복 설치 예외

공식 예제들을 참고해 습관적으로 `install(SSE)`를 먼저 적은 뒤 `routing { mcpStatelessStreamableHttp("/mcp") { ... } }`를 연결했습니다. 그랬더니 앱 실행 직후 `logcat`에 바로 예외가 찍혔습니다.

```text
E InAppMcpServer: io.ktor.server.application.DuplicatePluginException:
  Please make sure that you use unique name for the plugin and don't install it twice.
  Conflicting application plugin is already installed with the same key as `SSE`
  at io.modelcontextprotocol.kotlin.sdk.server.KtorServerKt.mcpStatelessStreamableHttp(KtorServer.kt:265)
```

스택 트레이스를 따라가 보니 `kotlin-sdk-server:0.14.0`의 `mcpStatelessStreamableHttp`가 내부에서 이미 `SSE` 플러그인을 설치하고 있었습니다. 바깥쪽 `install(SSE)`를 빼야 충돌이 사라집니다.

동시에 스택 트레이스 아래쪽에서 `Application.onCreate()` 메인 스레드에서 Ktor의 `runBlocking` 초기화가 돌고 있는 것도 눈에 띄었습니다. 서버 기동을 `CoroutineScope(SupervisorJob() + Dispatchers.IO)`로 옮겨 콜드 스타트 블로킹과 메인 스레드 네트워크 예외 가능성을 함께 막았습니다.

```kotlin
override fun start(container: AppContainer) {
  if (server != null) return
  serverScope.launch {
    val embedded = embeddedServer(CIO, host = "127.0.0.1", port = port) {
      routing {
        get("/health") {
          call.respondText(
            text = """{"status":"ok","transport":"stateless-streamable-http","endpoint":"/mcp"}""",
            contentType = ContentType.Application.Json,
          )
        }
        mcpStatelessStreamableHttp(path = "/mcp") {
          createMcpServer(container)
        }
      }
    }
    embedded.start(wait = false)
    server = embedded
  }
}
```

### 2. 앱을 재실행하면 MCP 세션이 끊기는 문제

Android 개발 중에는 코드를 고치고 `./gradlew installDebug`로 앱을 재설치하거나 프로세스를 강제 종료하는 일이 수시로 일어납니다. 일반적인 Stateful Streamable HTTP나 SSE 세션을 쓰면 앱 프로세스가 재시작되는 순간 메모리에 들고 있던 세션 ID가 사라져, 호스트의 AI 에이전트가 다음 툴을 호출할 때 세션 오류로 끊어집니다.

여기서 `mcpStatelessStreamableHttp`를 선택한 이유가 분명해집니다. 요청마다 서버 세션을 유지하지 않기 때문에, 실제로 `adb shell am force-stop dev.kezlab.shopmcp`로 프로세스를 완전히 죽였다가 다시 띄운 직후 `initialize` 핸드셰이크를 다시 보내지 않고 `tools/call` (`app_get_state`)을 바로 던져도 정상 응답이 돌아옵니다.

```bash
adb shell am force-stop dev.kezlab.shopmcp
adb shell am start -n dev.kezlab.shopmcp/.MainActivity
sleep 2

curl -sS -X POST http://127.0.0.1:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":99,"method":"tools/call","params":{"name":"app_get_state","arguments":{}}}'
```

앱을 고치고 다시 올릴 때마다 에이전트를 껐다 켤 필요가 없다는 뜻입니다.

## 자동로그인과 OkHttp API 모킹은 어떻게 붙였나

테스트 용이성을 높이기 위해 앱 안에 등록한 MCP 툴은 7개입니다.

- `auth_auto_login(role, name?, navigateTo?)`: `member`, `vip`, `expired` 세션을 즉시 주입하고 지정 화면으로 이동
- `auth_logout()`: 세션 초기화 후 로그인 화면 복귀
- `api_set_mock(path, statusCode, bodyJson?, delayMs?)`: OkHttp 인터셉터에 경로별 모킹 규칙 등록
- `api_clear_mocks()`: 등록된 모킹 규칙 전체 해제
- `feature_flag_set(key, enabled)`: `vip_banner_v2` 같은 런타임 플래그 변경
- `app_navigate(route, refresh?)`: `login`, `home`, `orders`로 즉시 이동 및 재조회 트리거
- `app_get_state()`: 현재 라우트, 로그인 세션, Feature Flag, 주문 화면 `OrdersUiState`, 활성 Mock 규칙, 최근 OkHttp 요청/응답 로그를 JSON으로 반환

API 모킹의 핵심은 `src/debug`에 둔 `AgentMockInterceptor`입니다. `ConcurrentHashMap`에 경로별 규칙을 보관하고, 일치하는 요청이 들어오면 지정한 `delayMs`만큼 지연시킨 뒤 `X-ShopMcp-Mocked: true` 헤더를 붙여 합성 응답을 돌려줍니다.

```kotlin
class AgentMockInterceptor(
  private val onRulesChanged: (List<ApiMockRule>) -> Unit,
) : Interceptor {
  private val rules = ConcurrentHashMap<String, ApiMockRule>()

  fun putRule(rule: ApiMockRule) {
    val normalizedPath = normalizePath(rule.path)
    rules[normalizedPath] = rule.copy(path = normalizedPath)
    onRulesChanged(activeRules())
  }

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val path = request.url.encodedPath
    val matched = rules[path]
      ?: rules.values.firstOrNull { rule -> path.endsWith(rule.path) }
      ?: return chain.proceed(request)

    if (matched.delayMs > 0L) {
      Thread.sleep(matched.delayMs.coerceAtMost(15_000L))
    }

    return Response.Builder()
      .request(request)
      .protocol(Protocol.HTTP_1_1)
      .code(matched.statusCode)
      .message(if (matched.statusCode in 200..299) "OK (Mocked)" else "Mocked Error")
      .header(ShopApiClient.HEADER_MOCKED, "true")
      .body(matched.bodyJson.toResponseBody("application/json; charset=utf-8".toMediaType()))
      .build()
  }
}
```

여기서 한 가지 디테일을 더했습니다. `ShopApiClient`의 `OkHttpClient` 체인 맨 앞에 경량 `NetworkLoggingInterceptor`를 함께 두어 최근 요청·응답(경로, 상태 코드, 소요 시간, `mocked` 여부, 응답 본문 미리보기)을 메모리에 쌓아둡니다. 에이전트가 `app_get_state()`를 호출하면 UI 상태와 네트워크 기록을 한꺼번에 받아 **"화면이 에러 카드를 띄웠을 뿐 아니라 실제로 `/api/v1/orders`가 `500` mocked 응답을 받았는지"**까지 검증하게 됩니다.

## 실제 AI 에이전트 테스트 영상으로 확인하기

말보다 실행 화면이 빠릅니다. Pixel 9 에뮬레이터에 `app-debug.apk`를 올리고 `adb forward tcp:8787 tcp:8787`을 연 뒤, 호스트 Mac에서 **Codex CLI**가 `http://127.0.0.1:8787/mcp`에 직접 붙어 두 가지 테스트 시나리오를 실행한 실제 녹화입니다. 오른쪽 화면은 에뮬레이터에서 `adb shell screenrecord`로 캡처한 원본 영상이고, 왼쪽 터미널은 각 MCP 툴 호출 시점에 맞춰 동기화한 실제 실행 로그입니다.

### 시나리오 1: VIP 자동로그인 + Feature Flag + 500 장애 모킹

첫 번째 프롬프트에서는 에이전트에게 다섯 단계를 순서대로 시켰습니다. 로그인 화면에서 시작해 VIP 자동로그인, `vip_banner_v2` 활성화, `/api/v1/orders` 500 에러 모킹(1,200ms 지연), 주문 화면 이동, 그리고 `app_get_state()`로 내부 상태 확인까지 한 번에 진행합니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-demo.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-demo.mp4' | relative_url }}">시나리오 1 실행 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">Codex CLI가 In-App MCP 툴 5개를 순차 호출해 VIP 로그인, 배너 플래그, 500 장애 화면, 내부 상태까지 검증하는 실제 녹화(23.6초).</figcaption>
</figure>

로그 타임스탬프를 보면 각 MCP 툴 호출 자체는 대부분 `10ms` 안팎으로 끝납니다. 상단 `IN-APP MCP` 디버그 바가 `last: app_get_state() | /api/v1/orders->500`으로 즉시 갱신되고, `1,200ms` 지연 로딩 뒤에 `HTTP 500 오류가 발생했습니다` 카드가 뜨는 흐름이 그대로 보입니다.

### 시나리오 2: 2.5초 지연 빈 목록 → 401 세션 만료 자동 로그아웃

두 번째 시나리오는 사람이 수동 QA로 재현하기 특히 번거로운 케이스입니다. 같은 주문 화면에서 먼저 `200 []` 응답에 `2,500ms` 지연을 걸어 로딩 스피너와 빈 상태 UI를 확인한 뒤, 곧바로 `401 Unauthorized`를 주입해 앱이 세션을 만료 처리하고 로그인 화면으로 되돌려 보내는지 검증합니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-demo.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-demo.mp4' | relative_url }}">시나리오 2 실행 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">2.5초 지연 빈 응답 확인 후 401 모킹으로 자동 로그아웃·세션 만료 배너 노출까지 검증하고 목을 정리하는 실제 녹화(28.6초).</figcaption>
</figure>

`401` 응답이 들어오자마자 `OrderScreen`이 `authSessionStore.expireSession(...)`을 호출해 `LoginScreen`으로 돌아가고, 에이전트가 `app_get_state()`로 `route=LOGIN`, `auth=SESSION_EXPIRED`를 확인한 뒤 `api_clear_mocks()`로 깔끔하게 뒷정리까지 마쳤습니다.

## Claude Code, Codex, AGY에서 똑같이 붙을까?

서버가 표준 Streamable HTTP MCP 스펙을 따르기 때문에, 앱 쪽 코드를 한 줄도 바꾸지 않고 여러 에이전트 클라이언트에서 같은 엔드포인트를 공유합니다. 호스트에서 포트 포워딩만 먼저 열어두면 됩니다.

```bash
adb forward tcp:8787 tcp:8787
```

그다음 사용 중인 에이전트에 `http://127.0.0.1:8787/mcp`를 등록합니다.

```bash
# Claude Code
claude mcp add --transport http shopmcp http://127.0.0.1:8787/mcp

# Codex CLI
codex mcp add shopmcp --url http://127.0.0.1:8787/mcp

# AGY (Antigravity CLI — http/https URL은 http transport로 자동 인식)
agy mcp add shopmcp http://127.0.0.1:8787/mcp
```

실제로 Claude Code에 임시 `--mcp-config`로 연결했을 때 초기화 로그에서 `shopmcp` 서버가 `status: "connected"`로 잡히고 `mcp__shopmcp__auth_auto_login`을 포함한 7개 툴이 전부 자동 등록되는 것을 확인했습니다. Codex CLI에서는 위 영상처럼 7개 툴을 라이브로 실행해 검증까지 마쳤고, `agy mcp add` 역시 HTTP URL 자동 감지를 지원합니다.

## Release APK에는 정말 한 줄도 안 들어가나?

디버그 백도어를 넣을 때 가장 신경 쓰이는 부분은 단연 **배포 빌드 유출**입니다. "sourceSet을 나눴으니 안 들어갔겠지"라고 넘기지 않고, 실제 `./gradlew assembleDebug assembleRelease`로 뽑힌 두 APK의 DEX 파일을 직접 스캔해봤습니다.

| 빌드 | APK 크기 | `McpDebugBridge` | `AgentMockInterceptor` | `io/modelcontextprotocol/` | `io/ktor/server/cio/` |
| --- | --- | --- | --- | --- | --- |
| `app-debug.apk` | `21.85 MB` | `121` | `15` | `3,709` | `183` |
| `app-release-unsigned.apk` | `12.15 MB` | `0` | `0` | `0` | `0` |

`app-release-unsigned.apk`에서는 MCP SDK, Ktor CIO 서버, `McpDebugBridge`, `AgentMockInterceptor` 문자열이 단 한 건도 검출되지 않았습니다. 디버그 APK 크기가 약 `9.7 MB` 늘어나지만 개발 빌드 한정이고, 릴리즈 바이너리에는 영향이 없습니다.

디버그 빌드 자체의 네트워크 노출도 신경 써야 합니다. 서버 바인딩을 `0.0.0.0`으로 열면 같은 Wi-Fi 망의 다른 기기에서 테스트 기기의 MCP 엔드포인트에 접근할 여지가 생깁니다. 반드시 `host = "127.0.0.1"`로 묶고 USB/에뮬레이터의 `adb forward`로만 통신하게 두어야 안전합니다.

## 모든 Android 프로젝트에 이걸 넣어야 할까?

직접 만들어 굴려보니 효과가 뚜렷한 지점과 굳이 과한 지점이 분명하게 갈렸습니다.

**도입 효과가 큰 경우**
- 로그인·권한 등급·Feature Flag 조합이 많아 특정 화면까지 들어가는 데만 몇십 초씩 걸리는 앱
- 결제, 주문, 인증 만료처럼 백엔드 장애(`500`, `401`, 타임아웃, 빈 응답) UI를 수시로 확인해야 하는 앱
- Claude Code, Codex, AGY로 코드를 고치자마자 에뮬레이터에서 곧바로 검증 루프를 돌리고 싶은 팀

**굳이 넣지 않아도 되는 경우**
- 화면 수가 적고 상태 조합이 단순해 기존 Compose Preview와 JVM 단위 테스트만으로 충분한 앱
- CI에서 매 PR마다 돌려야 하는 최종 회귀 테스트 게이트. 에이전트 호출은 탐색과 개발 중 검증에 강하지만, CI 게이트는 비용과 재현성을 생각해 `Espresso`나 `Maestro` YAML 같은 결정론적 테스트로 고정해 두는 편이 낫습니다.

Android 16부터 등장한 **Jetpack AppFunctions**와 헷갈릴 수도 있는데, 둘은 목적이 다릅니다. AppFunctions는 프로덕션 앱의 공식 도메인 기능을 OS와 시스템 어시스턴트에 노출하는 계약이고, 여기서 만든 In-App MCP 서버는 개발·QA 단계에서 `debug` 빌드의 인증·네트워크·상태를 마음대로 주무르기 위한 **에이전트용 테스트 백도어**입니다.

처음에는 "앱 안에 Ktor 서버까지 띄우는 게 조금 거창하지 않나?" 싶었습니다. 막상 붙여보니 `McpDebugBridge.kt`와 `AgentMockInterceptor.kt` 두 파일, 합쳐서 300줄 남짓한 디버그 코드만으로 로그인 우회와 API 장애 시나리오가 전부 자연어 프롬프트 한 줄로 바뀌었습니다. 사내 앱에 이미 디버그 메뉴(Debug Drawer)를 두고 계시다면, 그 액션을 MCP 툴 서너 개로만 노출해도 AI 에이전트와 협업하는 체감 속도가 확 달라질 겁니다.

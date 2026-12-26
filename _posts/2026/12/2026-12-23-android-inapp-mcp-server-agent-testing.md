---
layout: post
title: "[Android] 앱 안에 MCP 서버를 띄워 AI 에이전트로 자동로그인과 API 모킹 테스트하기"
description: "Android debug 빌드에 Ktor CIO와 Kotlin MCP SDK로 In-App MCP 서버를 넣고, AI 에이전트 자동로그인·OkHttp 모킹·WebView CDP 연동까지 확인한 기록입니다."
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
  - WebView
  - Compose
  - Testing
---

요즘은 AI 코딩 에이전트로 Android 화면을 고치고 에뮬레이터에서 바로 확인하는 흐름이 꽤 자연스러워졌습니다. `android` CLI나 외부 모바일 MCP 서버를 붙여두면 에이전트가 화면 트리를 읽고 버튼을 누르거나 스크린샷을 찍어 확인하는 작업까지 알아서 처리합니다.

그런데 조금만 실무에 가까운 상황을 재현하려고 하면 금방 막힙니다.

예를 들어 VIP 등급 계정에 `vip_banner_v2` 플래그가 켜진 상태에서 `/api/v1/orders`가 `500` 에러를 내려주거나, 응답이 2.5초 지연된 뒤 `401 Unauthorized`가 떨어져 로그아웃되는 화면을 확인해야 한다고 해보죠.

바깥에서 화면만 조작하는 도구로는 매번 로그인 화면에 계정 정보를 입력해야 합니다. 백엔드가 내가 원하는 타이밍에 마침 500이나 401을 내려줄 리도 없으니, 결국 개발자가 디버그 메뉴를 손으로 찾아 누르거나 임시 모킹 코드를 넣었다가 지우는 수작업으로 돌아가게 됩니다.

반대로 생각해보면 어떨까요? 에이전트가 앱 바깥에서 화면만 두드리는 대신, Android `debug` 빌드 안에 작은 MCP 서버를 띄워 자동로그인이나 API 모킹, Feature Flag 변경 같은 내부 기능을 직접 툴로 열어주는 것입니다.

오늘은 Jetpack Compose 샘플 앱의 `debug` 소스셋에 Ktor CIO와 공식 Kotlin MCP SDK로 In-App MCP 서버를 심고, 실제 에뮬레이터에서 에이전트로 테스트를 돌려본 과정을 설명해보겠습니다.

> **2026-12-26 업데이트:** 이 글의 초기 PoC 실험을 바탕으로 Ktor 서버와 MCP SDK 의존성을 걷어낸 독립 라이브러리 [**kez-lab/inapp-mcp**](https://github.com/kez-lab/inapp-mcp)로 정리했습니다. 기존에 따로 관리하던 Compose 샘플 앱(`android-inapp-mcp-sample`)도 이 저장소의 [`sample-android/`](https://github.com/kez-lab/inapp-mcp/tree/main/sample-android) 모듈로 통합해 두었습니다.
{: .prompt-info }

## 외부 UI 자동화만으로는 왜 번거로울까?

모바일 환경에 MCP를 붙이는 방식은 크게 두 가지입니다. `mobile-mcp`나 `Maestro`처럼 앱 바깥에서 ADB와 접근성 트리로 화면을 누르는 방식이 있고, 앱 안쪽에 디버그 전용 MCP 서버를 넣어 메모리 상태와 네트워크 인터셉터를 직접 건드리는 방식이 있습니다.

| 구분 | 외부 UI 제어 도구 (`mobile-mcp`, `Maestro` 등) | 앱 내부 MCP (`debug` 빌드 내장) |
| --- | --- | --- |
| 맡는 역할 | 실제 사용자처럼 탭, 스크롤, 화면 캡처 | 세션 주입, API 응답 모킹, Feature Flag 변경, 내부 상태 조회 |
| 사전 상태 준비 | 로그인과 온보딩 화면을 매번 UI로 통과 | `auth_auto_login("vip")` 한 번으로 즉시 진입 |
| 에러와 지연 재현 | 서버 상태나 외부 프록시 설정에 의존 | OkHttp 인터셉터에 `500`, `401`, `delayMs`를 런타임 주입 |
| 확인 범위 | 화면에 그려진 텍스트와 컴포넌트 | 화면에 안 보이는 `StateFlow` 값과 최근 네트워크 응답 로그 |

어느 한쪽이 다른 쪽을 대체하는 관계는 아닙니다.

로그인이나 에러 주입처럼 손이 많이 가는 밑준비는 앱 안쪽의 MCP가 맡고, 실제 화면이 제대로 그려졌는지나 터치 동선이 자연스러운지는 `android screen` 같은 외부 UI 도구로 확인하면 테스트가 훨씬 빨라집니다.

연결 구조도 단순합니다. `debug` 빌드만 로컬 루프백(`127.0.0.1:8787`)으로 포트를 열고, 호스트 Mac에서 `adb forward`로 이어주면 끝입니다.

```text
[Codex / Claude Code / AGY]
        │  HTTP POST http://127.0.0.1:8787/mcp (Stateless Streamable HTTP)
        ▼
  adb forward tcp:8787 tcp:8787
        │
        ▼
[Android Debug APK - 127.0.0.1:8787]
  ├── Ktor CIO + kotlin-sdk-server (McpDebugBridge)
  ├── AuthSessionStore      <-- auth_auto_login / auth_logout
  ├── FeatureFlagStore      <-- feature_flag_set
  ├── AgentMockInterceptor  <-- api_set_mock / api_clear_mocks (OkHttp)
  └── AppContainer State    <-- app_navigate / app_get_state
```

## debug 빌드에만 MCP 서버 넣기

샘플 앱은 로그인(`LoginScreen`), 상품 홈(`HomeScreen`), 주문 내역(`OrderScreen`) 세 화면으로 만들었습니다.

코드를 짜기 전에 제일 먼저 못 박아둔 기준은 `release` 빌드가 MCP 서버나 Ktor의 존재 자체를 모르게 분리하는 것이었습니다. `if (BuildConfig.DEBUG)` 분기만으로는 프로덕션 APK에 서버 라이브러리가 함께 묶여 들어갈 수 있으니까요.

그래서 `app/build.gradle.kts`에서 MCP와 Ktor 의존성은 모두 `debugImplementation`으로만 선언했습니다. Kotlin `2.3.20`, AGP `9.0.1`, `minSdk = 26` 환경에서 Kotlin 2.3 메타데이터와 호환되는 `kotlin-sdk-server:0.14.0`과 `ktor-server-cio:3.4.3` 조합을 사용했습니다. (참고로 `kotlin-sdk-server` `0.15.0` 이상은 Kotlin `2.4` 메타데이터를 요구해서 버전 선택에 주의해야 합니다.)

```kotlin
dependencies {
  implementation(libs.okhttp)
  implementation(libs.kotlinx.serialization.json)

  // release APK에는 포함되지 않도록 debugImplementation으로만 선언
  debugImplementation(libs.mcp.kotlin.sdk.server)
  debugImplementation(libs.ktor.server.cio)
  debugImplementation(libs.ktor.server.sse)
}
```

공통 소스셋(`src/main`)에는 빈 껍데기 인터페이스인 `DebugBridge`와 아무 동작도 하지 않는 `NoOpDebugBridge`만 두었습니다. 그리고 `src/debug`와 `src/release`에 같은 이름의 `DebugBridgeFactory`를 각각 만들어 구현체를 갈랐습니다.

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

`ShopMcpApplication.onCreate()`에서는 `DebugBridgeFactory.create()`만 호출합니다. 이렇게 해두면 `release` 빌드에서는 `OkHttpClient`에 모킹 인터셉터가 붙지 않고, 포트도 열리지 않으며, 화면 상단의 디버그 상태 바도 그려지지 않습니다.

## 실행하자마자 마주친 두 가지 문제

컴파일은 한 번에 통과했는데, 막상 Pixel 9 에뮬레이터에 앱을 올리자마자 두 가지 문제를 겪었습니다.

### SSE 플러그인 중복 설치 예외

처음에는 Ktor 서버 예제들을 보던 습관대로 `install(SSE)`를 먼저 적고, 그 아래 `routing` 블록에 `mcpStatelessStreamableHttp("/mcp")`를 붙였습니다. 그랬더니 앱이 뜨자마자 `logcat`에 예외가 찍히면서 서버가 죽더군요.

```text
E InAppMcpServer: io.ktor.server.application.DuplicatePluginException:
  Please make sure that you use unique name for the plugin and don't install it twice.
  Conflicting application plugin is already installed with the same key as `SSE`
  at io.modelcontextprotocol.kotlin.sdk.server.KtorServerKt.mcpStatelessStreamableHttp(KtorServer.kt:265)
```

스택 트레이스에 찍힌 `KtorServer.kt:265`를 열어보니 `mcpStatelessStreamableHttp`가 내부에서 이미 `SSE` 플러그인을 설치하고 있었습니다. 바깥에 적어둔 `install(SSE)`를 지우니 바로 해결됐습니다.

로그를 보다가 한 가지 더 고친 부분이 있습니다. `Application.onCreate()` 메인 스레드에서 Ktor 엔진 초기화를 바로 호출하고 있었는데, 콜드 스타트를 붙잡을 뿐 아니라 네트워크 초기화 예외가 생길 여지도 있었습니다. 서버 기동 전체를 `Dispatchers.IO` 코루틴 안으로 옮겨 메인 스레드와 분리했습니다.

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

### 앱을 다시 띄우면 끊기는 MCP 세션

Android 개발을 하다 보면 코드를 조금 고치고 `./gradlew installDebug`로 앱을 다시 깔거나 프로세스를 강제 종료하는 일이 몇 분마다 반복됩니다.

만약 서버가 세션 ID를 메모리에 들고 있는 Stateful 방식으로 동작한다면 어떨까요? 앱 프로세스가 재시작되는 순간 기존 세션이 날아가 버려서, 호스트에 떠 있는 Claude Code나 Codex가 다음 툴을 호출할 때 세션 에러를 내며 멈추게 됩니다.

제가 `mcpStatelessStreamableHttp`를 고른 이유가 바로 여기 있습니다. 요청마다 서버 세션을 유지하지 않기 때문에 앱이 죽었다가 다시 살아나도 에이전트 연결을 다시 맺을 필요가 없습니다.

실제로 프로세스를 강제로 죽이고 다시 띄운 직후, `initialize` 핸드셰이크 없이 곧바로 `tools/call` 요청을 던져보면 정상 응답이 내려옵니다.

```bash
adb shell am force-stop dev.kezlab.shopmcp
adb shell am start -n dev.kezlab.shopmcp/.MainActivity
sleep 2

curl -sS -X POST http://127.0.0.1:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":99,"method":"tools/call","params":{"name":"app_get_state","arguments":{}}}'
```

코드를 수정해 다시 빌드하고 올린 뒤에도 켜두었던 에이전트 창에서 대화를 그대로 이어갈 수 있어서 개발 흐름이 끊기지 않습니다.

## 자동로그인과 OkHttp 모킹 연결하기

샘플 앱에는 자주 손이 가는 작업 위주로 7개의 MCP 툴을 등록했습니다.

- `auth_auto_login(role, name?, navigateTo?)`: `member`, `vip`, `expired` 세션을 바로 주입하고 원하는 화면으로 이동
- `auth_logout()`: 세션 초기화 후 로그인 화면으로 복귀
- `api_set_mock(path, statusCode, bodyJson?, delayMs?)`: OkHttp 인터셉터에 경로별 응답 코드, JSON 본문, 지연 시간 등록
- `api_clear_mocks()`: 등록된 모킹 규칙 전체 초기화
- `feature_flag_set(key, enabled)`: `vip_banner_v2` 같은 런타임 플래그 토글
- `app_navigate(route, refresh?)`: `login`, `home`, `orders` 화면 전환 및 재조회
- `app_get_state()`: 현재 화면 라우트, 로그인 세션, 플래그, 주문 화면 UI 상태, 활성 모킹 규칙, 최근 네트워크 로그를 JSON으로 반환

API 모킹은 `src/debug`에 둔 `AgentMockInterceptor`가 담당합니다. `ConcurrentHashMap`에 경로별 규칙을 들고 있다가 일치하는 요청이 지나가면 `delayMs`만큼 대기한 뒤 합성 응답을 만들어 돌려줍니다.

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

화면만 바뀌고 끝이면 한 가지 아쉬운 점이 남습니다. 화면에 에러 문구가 떴더라도 이게 정말 `/api/v1/orders`가 `500` 모킹 응답을 받아서 뜬 건지, 아니면 파싱 오류 같은 다른 예외 때문에 뜬 건지 화면 캡처만으로는 구분하기 어렵거든요.

그래서 `OkHttpClient` 체인 앞단에 최근 요청 경로, 상태 코드, 소요 시간, `X-ShopMcp-Mocked` 헤더 여부를 메모리에 기록하는 작은 로깅 인터셉터를 함께 붙여두었습니다. 에이전트가 `app_get_state()`를 호출하면 현재 Compose UI 상태와 실제 네트워크 수신 기록을 한 번에 대조해 확인할 수 있습니다.

## 실제로 에이전트를 붙여 돌려보니

코드만 보면 체감이 잘 안 될 수 있으니 실제 실행 녹화를 잠깐 보시죠.

Pixel 9 에뮬레이터에 `app-debug.apk`를 띄우고 `adb forward tcp:8787 tcp:8787`을 연결한 뒤, 호스트 Mac에서 Codex CLI가 `http://127.0.0.1:8787/mcp`를 호출해 두 가지 시나리오를 검증한 영상입니다. 오른쪽은 `adb shell screenrecord`로 뜬 에뮬레이터 원본 화면이고, 왼쪽은 각 툴 호출 타임스탬프에 맞춰 동기화한 실행 로그입니다.

### VIP 자동로그인 뒤 500 장애 띄우기

첫 번째 테스트에서는 로그인 화면에서 시작해 VIP 자동로그인, `vip_banner_v2` 플래그 활성화, `/api/v1/orders` 500 에러 모킹(1,200ms 지연), 주문 내역 진입, 그리고 `app_get_state()` 검증까지 한 프롬프트로 실행했습니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-demo.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/android-inapp-mcp/inapp-mcp-vip-500-demo.mp4' | relative_url }}">시나리오 1 실행 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">Codex CLI가 In-App MCP 툴 5개를 호출해 VIP 로그인, 배너 플래그, 500 에러 화면, 내부 상태까지 확인하는 실행 화면(23.6초).</figcaption>
</figure>

로그에 찍힌 소요 시간을 보면 개별 MCP 툴 호출은 대부분 `10ms` 안팎에서 끝납니다. UI 자동화로 이메일과 비밀번호를 치고 기다리는 시간이 통째로 사라지고, 1,200ms 로딩 스피너 뒤에 `HTTP 500 오류가 발생했습니다` 카드가 뜨는 장면만 정확히 검증합니다.

### 2.5초 지연 응답과 401 세션 만료

두 번째는 수동으로 테스트할 때 유독 귀찮은 시나리오입니다. 같은 주문 화면에서 먼저 `200 []` 빈 배열 응답에 2,500ms 지연을 걸어 로딩과 빈 화면 UI를 확인하고, 이어서 `401 Unauthorized`를 주입해 앱이 세션을 만료시키고 로그인 화면으로 되돌아가는지 확인했습니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-demo.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/android-inapp-mcp/inapp-mcp-edge-cases-demo.mp4' | relative_url }}">시나리오 2 실행 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">2.5초 지연 빈 목록 확인 후 401 응답으로 자동 로그아웃과 세션 만료 배너를 검증하고 모킹을 해제하는 실행 화면(28.6초).</figcaption>
</figure>

`401`이 떨어지자마자 `OrderScreen`이 세션을 만료 처리하고 `LoginScreen`으로 복귀합니다. 에이전트는 `app_get_state()`로 `route=LOGIN`과 `auth=SESSION_EXPIRED`까지 확인한 뒤 `api_clear_mocks()`로 등록해둔 모킹 규칙을 지우고 마무리합니다.

## Claude Code, Codex, AGY에서도 그대로 붙을까?

표준 Streamable HTTP MCP 스펙을 그대로 썼기 때문에 에이전트마다 앱 코드를 따로 손볼 일은 없습니다. 포트 포워딩만 먼저 한 번 열어두면 됩니다.

```bash
adb forward tcp:8787 tcp:8787
```

그다음 평소 쓰는 CLI 에이전트에 로컬 엔드포인트를 등록합니다.

```bash
# Claude Code
claude mcp add --transport http shopmcp http://127.0.0.1:8787/mcp

# Codex CLI
codex mcp add shopmcp --url http://127.0.0.1:8787/mcp

# AGY (http/https URL은 http transport로 자동 인식)
agy mcp add shopmcp http://127.0.0.1:8787/mcp
```

Claude Code에서도 임시 `--mcp-config`를 넘겨 확인해보니 초기화 직후 `shopmcp`가 `status: "connected"`로 올라오고 `mcp__shopmcp__auth_auto_login`을 비롯한 7개 툴이 모두 잡혔습니다. 한 번 앱 안에 만들어두면 팀원마다 쓰는 코딩 에이전트가 달라도 똑같이 붙여 쓸 수 있습니다.

## Release APK에는 정말 안 들어갈까?

디버그 전용 서버를 넣을 때 가장 찝찝한 건 역시 배포 빌드에 코드가 섞여 나가는 사고입니다. 소스셋을 나눴으니 괜찮겠지 하고 넘어가기보다, `./gradlew assembleDebug assembleRelease`로 뽑은 두 APK 안의 DEX 파일 문자열을 직접 훑어봤습니다.

| 빌드 | APK 크기 | `McpDebugBridge` | `AgentMockInterceptor` | `io/modelcontextprotocol/` | `io/ktor/server/cio/` |
| --- | --- | --- | --- | --- | --- |
| `app-debug.apk` | `21.85 MB` | `121` | `15` | `3,709` | `183` |
| `app-release-unsigned.apk` | `12.15 MB` | `0` | `0` | `0` | `0` |

`app-release-unsigned.apk`에서는 MCP SDK와 Ktor CIO는 물론이고 `McpDebugBridge`, `AgentMockInterceptor` 흔적이 한 건도 나오지 않았습니다. `debug` APK 용량이 약 `9.7 MB` 늘어나긴 하지만 개발용 빌드에 한정되고 배포 바이너리는 깔끔하게 유지됩니다.

## 로컬 포트만 막아두면 안전할까?

처음에는 서버 호스트를 `0.0.0.0` 대신 `127.0.0.1`로 묶고 `adb forward`로만 통신하게 했으니 보안은 충분하다고 생각했습니다. 같은 Wi-Fi에 붙은 외부 기기에서는 애초에 포트에 접근할 수 없으니까요.

그러다 비슷한 시기에 일본 택시 앱 『GO』의 iOS 팀이 올린 [iOS 앱 내장 MCP 서버 구축기](https://techblog.goinc.jp/entry/2026/12/20/090000)를 읽게 됐습니다. 시뮬레이터 위 iOS 앱 안에 MCP 서버를 넣어 Docker Sandbox 안의 Codex와 Claude Code가 위치 좌표와 API 모킹을 바꾸게 만든 사례인데, 구현 방식은 제 샘플과 꽤 달랐습니다. 외부 라이브러리를 아예 쓰지 않고 Apple의 `NWListener` 위에서 HTTP POST `/mcp`와 JSON-RPC를 직접 파싱했더군요.

이 글을 읽으면서 제 샘플에도 당장 보강해야겠다고 느낀 안전장치가 있었습니다.

첫째는 브라우저가 보내는 `Origin` 헤더 차단입니다. `127.0.0.1`로 포트를 묶어두더라도, 개발자 Mac의 웹 브라우저에 열린 페이지가 스크립트로 `http://127.0.0.1:8787/mcp`를 찌르는 경로(DNS Rebinding이나 CSRF)는 남습니다. MCP의 Streamable HTTP 스펙에서도 `localhost` 바인딩과 함께 `Origin` 헤더 검증을 명시하고 있습니다.

우리는 브라우저가 아니라 CLI 에이전트에서만 호출할 서버이니, GO 팀처럼 `Origin` 헤더가 달린 요청은 아예 거부해버리는 쪽이 깔끔합니다. 샘플 앱의 `McpDebugBridge`에도 Ktor 인터셉터를 바로 추가해봤습니다.

```kotlin
val embedded = embeddedServer(CIO, host = "127.0.0.1", port = port) {
  intercept(ApplicationCallPipeline.Plugins) {
    if (call.request.headers[HttpHeaders.Origin] != null) {
      call.respondText(
        text = """{"error":"Forbidden","message":"Browser Origin header is rejected by In-App MCP server."}""",
        contentType = ContentType.Application.Json,
        status = HttpStatusCode.Forbidden,
      )
      finish()
    }
  }
  routing { /* /health, mcpStatelessStreamableHttp("/mcp") */ }
}
```

다시 빌드해서 올린 뒤 `curl -H "Origin: https://evil.example"`을 붙여 호출해보니 바로 `403 Forbidden`으로 막히고, 헤더가 없는 일반 에이전트 요청만 통과했습니다.

둘째는 여러 에뮬레이터를 띄웠을 때의 타겟 구분입니다. 앞서 저는 앱 재실행 직후 재연결 없이 바로 쓰려고 Stateless 구성을 택했습니다. 혼자 에뮬레이터 한 대로 개발할 때는 이게 편하지만, 에뮬레이터를 두세 대 띄워두거나 앱이 재시작된 줄 모르고 에이전트가 이전 상태 기준으로 변경 요청을 보내면 엉뚱한 프로세스를 건드릴 수 있습니다.

GO 팀은 상태 조회 툴이 프로세스마다 새로 발급되는 `instance_id`를 내려주고, 설정을 바꾸는 모든 툴이 이 값을 필수로 받아 대조하게 만들었습니다. 저도 샘플 앱의 `/health`와 `app_get_state()`에 프로세스별 `instanceId`(UUID)와 `pid`를 먼저 넣어두었습니다. 평소 단일 기기에서는 Stateless의 편리함을 그대로 쓰고, 멀티 에뮬레이터 실험을 돌릴 때만 `instanceId` 검증을 켜는 식으로 타협하면 꽤 실용적입니다.

실제 서비스 앱에 들어간다면 여기에 두 가지를 더 챙길 만합니다. `ProcessLifecycleOwner`로 앱이 포그라운드에 있을 때만 변경을 허용하고 사람이 디버그 화면을 직접 만지는 중에는 에이전트 수정을 막아 값 충돌을 피하는 것, 그리고 기존 디버그 메뉴(Debug Drawer) 코드를 복사하지 않고 공통 저장소로 빼내 UI와 MCP가 같은 함수를 타게 만드는 것입니다. 이 두 가지만 지켜도 나중에 디버그 코드가 두 벌로 갈라져 고생할 일이 줄어듭니다.

## WebView는 CDP가 있는데 왜 In-App MCP가 더 필요할까?

실무 Android 앱은 네이티브 화면과 `WebView`가 섞여 있는 하이브리드 구조가 많습니다. 그런데 Android `WebView`는 `debug` 빌드에서 `WebView.setWebContentsDebuggingEnabled(true)`만 켜두면 이미 Chrome DevTools Protocol(CDP)을 열 수 있습니다.

```bash
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
```

이렇게 포트를 이어서 `chrome-devtools-mcp`나 Playwright를 붙이면 웹뷰 안의 DOM과 CSS를 읽고, 웹 버튼을 누르고, 콘솔 에러나 웹 내부 `fetch` 요청까지 다 볼 수 있죠.

그렇다면 하이브리드 앱에서는 CDP만 쓰면 충분할까요?

막상 따져보면 CDP는 웹뷰 엔진 안쪽까지만 볼 수 있다는 한계가 뚜렷합니다. 하이브리드 앱에서 유독 재현하기 까다로운 버그는 대개 웹과 네이티브가 맞물리는 경계에서 터집니다.

가장 먼저 부딪히는 건 재빌드할 때마다 바뀌는 PID입니다. 앱을 다시 깔거나 재시작하면 `webview_devtools_remote_<pid>`의 숫자가 매번 바뀌어서 `/proc/net/unix`를 다시 뒤져야 합니다. 앞서 `app_get_state()`에 넣어둔 `pid`에 현재 마운트된 WebView의 URL과 소켓 이름을 함께 내려주는 툴 하나만 보태도, 에이전트가 알아서 새 소켓으로 `adb forward`를 갱신하고 CDP를 바로 연결할 수 있습니다.

더 큰 사각지대는 `@JavascriptInterface`나 `WebMessagePort`로 연결된 네이티브 브릿지입니다. 웹 화면에서 `window.AndroidBridge.requestPayment()`나 생체인증, 카메라, 위치 권한 브릿지를 호출하는 순간 실행 흐름은 Kotlin 코드로 넘어갑니다. CDP는 그 너머에서 무슨 일이 벌어지는지 보지 못하고 반환값을 조작할 수도 없습니다. 이 브릿지 계층을 In-App MCP로 감싸서 특정 브릿지 메서드의 모킹 응답(결제 취소, 생체인증 실패, 권한 거부 등)을 주입하고 오간 메시지 로그를 조회하게 만들면 실기기를 손으로 조작하지 않아도 엣지케이스를 쉽게 재현할 수 있습니다.

인증 동기화도 마찬가지입니다. 네이티브 쪽 로그인 토큰만 주입해놓고 `CookieManager` 쿠키나 `loadUrl(url, additionalHttpHeaders)`로 넘기는 커스텀 헤더를 맞추지 않으면, 웹뷰에 들어가자마자 웹 로그인 페이지로 다시 튕깁니다. `auth_auto_login`이 네이티브 세션과 `CookieManager` 쿠키를 한 번에 세팅해주고, 필요하면 로컬 프론트 서버(`http://10.0.2.2:3000`)나 스테이징 URL을 바로 열게 해주는 편이 훨씬 매끄럽습니다. 앱이 `WebViewClient.shouldInterceptRequest()`에서 요청을 직접 가로채 캐싱이나 인증을 처리하는 구조라면, 그 네이티브 인터셉트 지점에도 모킹 규칙을 함께 걸어줄 수 있고요.

샘플 앱에 반영한 `pid` 노출을 바탕으로 하이브리드 앱에서 세 도구의 역할을 나누면 다음과 같은 그림이 됩니다.

```text
[AI Agent - Codex / Claude Code / AGY]
   ├── In-App MCP (127.0.0.1:8787/mcp)
   │      ├── auth_auto_login + CookieManager 쿠키 동기화
   │      ├── OkHttp 및 shouldInterceptRequest 모킹
   │      ├── @JavascriptInterface 브릿지 응답 모킹과 호출 로그 조회
   │      └── 현재 pid, webview_devtools_remote_<pid>, 로드된 URL 반환
   │
   ├── WebView CDP (chrome-devtools-mcp -> 127.0.0.1:9222)
   │      └── 웹뷰 DOM/CSS 검사, JS 콘솔 에러 확인, 웹 UI 조작
   │
   └── 외부 Native UI 도구 (android CLI / mobile-mcp)
          └── 네이티브 화면 터치, 시스템 권한 팝업 처리, 화면 캡처와 녹화
```

CDP는 웹뷰 안쪽을, In-App MCP는 네이티브 상태와 웹 브릿지를, 외부 UI 도구는 OS 화면 바깥을 각각 맡는 셈입니다. 서로 잘하는 영역만 맡기면 억지로 한 도구로 다 해결하려 할 때보다 훨씬 덜 꼬입니다.

## 모든 프로젝트에 넣어야 할까?

직접 만들어 돌려보니 효과가 확실한 앱과 굳이 넣을 필요 없는 경우가 꽤 선명하게 나뉘었습니다.

화면 수가 적고 상태가 단순한 앱이라면 기존의 Compose Preview와 JVM 단위 테스트만으로도 충분합니다. PR마다 자동으로 도는 CI 회귀 테스트 게이트 역시 LLM 에이전트에게 맡기기보다 `Espresso`나 `Maestro` 시나리오처럼 매번 똑같이 도는 결정론적 테스트로 고정해두는 편이 비용이나 재현성 면에서 낫습니다.

반대로 다음과 같은 앱에서는 체감이 꽤 큽니다.

- 계정 등급, 권한, Feature Flag 조합이 많아서 원하는 화면 하나 들어가려면 매번 몇십 초씩 세팅해야 하는 앱
- 결제 실패, 주문 조회 500 에러, 401 세션 만료, 느린 네트워크처럼 서버가 알아서 만들어주지 않는 상황을 자주 확인해야 하는 앱
- 웹뷰와 네이티브 브릿지가 얽혀 있어 프론트 변경과 네이티브 콜백을 한 자리에서 같이 맞춰봐야 하는 하이브리드 앱

간혹 Android 16부터 들어온 Jetpack AppFunctions와 역할이 겹치는지 헷갈릴 수 있는데, 지향점이 다릅니다. AppFunctions는 정식 출시된 앱의 기능을 OS나 시스템 어시스턴트에 노출하기 위한 프로덕션 계약이고, 여기서 다룬 In-App MCP는 개발과 QA 단계에서 `debug` 빌드의 내부 상태를 빠르게 주무르기 위한 개발용 도구입니다.

처음 시작할 때는 "테스트 좀 편하게 하자고 앱 안에 Ktor 서버까지 띄우는 게 너무 거창한가?" 싶었습니다. 막상 붙여보니 `McpDebugBridge.kt`와 `AgentMockInterceptor.kt` 두 파일, 다 합쳐 300줄 남짓한 디버그 코드만으로 로그인 우회와 에러 재현이 프롬프트 한 줄로 끝났습니다.

이미 프로젝트에 사내 디버그 메뉴가 만들어져 있다면 새로 다 짤 필요도 없습니다. 평소 손으로 제일 자주 누르던 디버그 기능 두세 개만 골라 MCP 툴로 연결해보세요. 에이전트에게 화면 수정을 맡긴 뒤 검증까지 이어지는 속도가 확 달라지는 걸 바로 느끼실 겁니다.

## 이후 라이브러리로 정리하면서 바뀐 점

이 글을 쓴 뒤 실제로 여러 프로젝트에 붙여보려다 보니 걸리는 지점이 몇 가지 보였습니다. 가장 큰 건 역시 의존성이었습니다. 디버그 도구 하나 넣자고 Ktor 서버와 Kotlin MCP SDK를 통째로 끌어오면 앱 본체의 코루틴이나 직렬화 버전과 부딪히기 쉽습니다. 매번 `src/debug`와 `src/release`에 브릿지 파일을 나눠 두는 작업도 은근히 번거로웠습니다.

그래서 이 PoC 코드를 아예 [**kez-lab/inapp-mcp**](https://github.com/kez-lab/inapp-mcp) 라이브러리로 새로 정리했습니다. 핵심 구조가 어떻게 달라졌는지 간단히만 짚어두겠습니다.

- **Ktor 서버 제거 및 무의존성 코어**: `:inapp-mcp-core`가 약 77 KB짜리 순수 `java.net.ServerSocket` 루프백 서버로 직접 동작해 디버그 빌드 의존성 충돌을 없앴습니다.
- **Chucker 방식의 `*-no-op` 아티팩트와 DEX 검증**: Gradle 플러그인을 적용하면 `release` 빌드에 자동으로 `*-no-op` 아티팩트가 들어가고, CI에서 릴리스 APK DEX에 MCP 런타임 참조가 0건인지 검사합니다.
- **네트워크와 로컬 저장소 확장**: OkHttp뿐 아니라 Retrofit 엔드포인트 자동 탐색, Ktor Client, 응답을 잠깐 붙잡아 로딩·경합 화면을 확인하는 Hold-and-Release 모킹을 붙였고, Room/SQLite·SharedPreferences·DataStore 조회와 수정도 지원합니다.
- **인프로세스 상태 스냅샷과 롤백**: `state_snapshot`과 `state_restore`를 추가해 에이전트가 에러 시나리오를 여러 번 연속으로 테스트한 뒤에도 `adb`로 앱 데이터를 초기화하지 않고 처음 상태로 바로 되돌릴 수 있게 했습니다.

이 글에서 소개한 ShopMcp Compose 샘플 앱 역시 별도 저장소 대신 [`kez-lab/inapp-mcp/sample-android`](https://github.com/kez-lab/inapp-mcp/tree/main/sample-android) 경로로 옮겨 라이브러리 기준으로 동작하도록 통합해 두었습니다.

## 참고 자료

- [inapp-mcp 라이브러리 GitHub 저장소: kez-lab/inapp-mcp](https://github.com/kez-lab/inapp-mcp)
- [통합 Compose 샘플 앱 (ShopMcp): kez-lab/inapp-mcp/sample-android](https://github.com/kez-lab/inapp-mcp/tree/main/sample-android)
- [GO Tech Blog: iOSアプリにMCPサーバーを組み込み、AIエージェントからデバッグ機能を操作する](https://techblog.goinc.jp/entry/2026/12/20/090000)
- [Model Context Protocol: Transports (Streamable HTTP)](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- [Model Context Protocol: Official Kotlin SDK](https://github.com/modelcontextprotocol/kotlin-sdk)
- [Chrome for Developers: Remote debugging WebViews](https://developer.chrome.com/docs/devtools/remote-debugging/webviews/)

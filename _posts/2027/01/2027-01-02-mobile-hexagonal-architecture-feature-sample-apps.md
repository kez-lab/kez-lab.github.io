---
layout: post
title: "[AI/Android] AI 시대 모바일 개발에서 헥사고날 아키텍처와 피처 샘플앱이 중요해진 이유"
display_title: "AI 시대 모바일 헥사고날 아키텍처와 피처 샘플앱"
heading_title: "AI 시대 모바일 개발에서 헥사고날 아키텍처와 피처 샘플앱이 중요해진 이유"
topic_label: "AI · Android"
description: "모바일에서 과한 설계로 여겨지던 헥사고날 아키텍처가 AI 에이전트 개발과 피처 샘플앱 단독 검증에서 왜 실용적인 전제가 되는지 모듈 의존성과 DI 코드로 풀어 봅니다."
date: 2027-01-02T00:15:00+09:00
categories:
  - Software Engineering
  - Android
related_posts:
  - /posts/why-code-structure-matters-in-the-ai-era/
  - /posts/android-inapp-mcp-server-agent-testing/
  - /posts/mobile-sdd-verification-architecture/
tags:
  - Android
  - Kotlin
  - AI Agent
  - Hexagonal Architecture
  - Modularization
  - Sample App
  - Testing
---

모바일 개발에서 헥사고날 아키텍처(Ports and Adapters, 포트와 어댑터 패턴)는 오랫동안 "백엔드에서는 좋지만 앱에서는 좀 과한 설계 아닌가?"라는 시선을 받았습니다.

솔직히 그렇게 느낄 만한 이유가 충분했습니다. 인터페이스(`Port`)를 만들고, 구현체(`Adapter`)를 나누고, 서버 응답 DTO를 도메인 모델로 바꾸는 매퍼까지 일일이 작성하려면 손이 정말 많이 갑니다. 그렇게 공들여 분리해 놓아도 운영 중에 Room을 다른 로컬 DB로 바꾸거나 Retrofit을 다른 네트워크 라이브러리로 교체하는 일은 거의 일어나지 않죠. 무엇보다 앱을 움직이게 하는 진입점이 결국 사용자의 화면 터치 하나뿐인 것처럼 보였습니다.

그런데 AI 코딩 에이전트와 함께 기능을 만들고 에뮬레이터에서 결과를 확인하는 일이 일상이 되면서 계산이 꽤 달라졌습니다.

예전에는 인터페이스와 매퍼를 손으로 타이핑하는 시간이 아까웠다면, 지금은 코드를 짜는 시간보다 **에이전트가 고친 화면 하나를 실제로 띄워서 확인하는 데 걸리는 시간**이 훨씬 큰 병목입니다. 결제 예외 처리나 버튼 상태 하나를 고쳤을 뿐인데 매번 거대한 `:app` 모듈 전체를 빌드하고, 로그인부터 온보딩을 거쳐 해당 화면까지 찾아 들어가야 한다면 어떨까요? 에이전트가 코드를 아무리 몇 초 만에 짜 주어도 전체 개발 속도는 느려질 수밖에 없습니다.

이 답답함을 줄이려고 수정한 기능만 바로 띄우는 작은 **피처 샘플앱(Micro-App)**을 시도해 보면, 결국 모듈 사이의 의존성을 어떻게 끊어낼 것인가라는 문제와 마주치게 됩니다.

오늘은 AI 에이전트와 일하는 모바일 환경에서 왜 헥사고날 아키텍처와 피처 샘플앱이 한 쌍으로 맞물리는지, 모듈 의존성과 DI(의존성 주입) 코드를 따라가며 쉽게 풀어보겠습니다.

## 이제 앱 기능을 실행하는 주체는 화면 터치 하나가 아니다

헥사고날 아키텍처는 이름만 거창하지 원리는 단순합니다.

앱의 핵심 규칙(Core)을 한가운데 두고, **왼쪽에는 이 기능을 실행시키는 진입점(Driving Adapter)**을, **오른쪽에는 이 기능이 데이터를 가져오거나 저장할 때 부르는 외부 도구(Driven Adapter)**를 둡니다. 그리고 양쪽 모두 핵심 코드에 직접 달라붙지 않고, `Port`라는 인터페이스(콘센트 규격)를 거쳐서만 연결하는 방식입니다.

과거 모바일 앱에서 이 구조가 유독 어색했던 이유는 왼쪽 진입점 자리에 Jetpack Compose나 XML 화면 하나만 덩그러니 매달려 있었기 때문입니다. 부르는 곳이 화면 하나뿐인데 굳이 번거롭게 콘센트 규격을 따로 파 둘 이유가 적었죠.

하지만 최근 [앱 안에 MCP 서버를 띄워 AI 에이전트로 테스트하는 구조](/posts/android-inapp-mcp-server-agent-testing/)([`kez-lab/inapp-mcp`](https://github.com/kez-lab/inapp-mcp))를 직접 만들어 쓰면서 이 전제가 완전히 달라졌다는 걸 체감했습니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="hex-svg" viewBox="0 0 860 360" role="img" aria-label="왼쪽의 운영 앱 UI, 피처 샘플앱, In-App MCP 툴, JVM 테스트가 피처 핵심 로직을 실행하고, 오른쪽의 포트 뒤에 실제 Retrofit·Room 어댑터와 시나리오용 가짜 어댑터가 교체 가능한 형태로 연결된 모바일 헥사고날 구조도" style="width:100%;min-width:660px;height:auto;display:block;">
  <style>
    .hex-svg { --svg-red: #b91c1c; --svg-green: #047857; --svg-amber: #b45309; --svg-blue: #1d4ed8; }
    @media (prefers-color-scheme: dark) {
      html:not([data-mode="light"]) .hex-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --svg-blue: #60a5fa; }
    }
    html[data-mode="dark"] .hex-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --svg-blue: #60a5fa; }
  </style>
  <rect x="4" y="4" width="852" height="352" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>

  <!-- Left: Driving Adapters -->
  <rect x="22" y="22" width="236" height="316" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-blue)" stroke-width="1.4"/>
  <text x="38" y="48" fill="var(--svg-blue)" font-size="14.5" font-weight="700">왼쪽: 기능을 실행하는 쪽</text>

  <rect x="38" y="66" width="204" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="88" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="700">① 운영 앱 Compose 화면</text>
  <text x="52" y="106" fill="var(--text-muted-color, #656d76)" font-size="11.5">실제 사용자 터치 · 전체 앱 탐색</text>

  <rect x="38" y="130" width="204" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="52" y="152" fill="var(--svg-green)" font-size="13" font-weight="700">② 피처 샘플앱 (Micro-App)</text>
  <text x="52" y="170" fill="var(--text-muted-color, #656d76)" font-size="11.5">로그인 생략 · 원하는 상태 즉시 실행</text>

  <rect x="38" y="194" width="204" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-blue)" stroke-width="1.4"/>
  <text x="52" y="216" fill="var(--svg-blue)" font-size="13" font-weight="700">③ In-App MCP · CLI 도구</text>
  <text x="52" y="234" fill="var(--text-muted-color, #656d76)" font-size="11.5">AI 에이전트의 액션 호출 · 상태 조회</text>

  <rect x="38" y="258" width="204" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="280" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="700">④ JVM 단위 테스트</text>
  <text x="52" y="298" fill="var(--text-muted-color, #656d76)" font-size="11.5">에뮬레이터 없이 빠른 상태 검증</text>

  <!-- Center: Feature Core -->
  <rect x="292" y="46" width="276" height="268" rx="14" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="430" y="76" text-anchor="middle" fill="var(--svg-green)" font-size="15" font-weight="700">결제 핵심 로직 (:feature:checkout)</text>
  <text x="430" y="96" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">네트워크·DB·Hilt를 모르는 순수 코드</text>

  <rect x="312" y="114" width="236" height="56" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-blue)" stroke-width="1.3"/>
  <text x="430" y="137" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="700">화면 상태 · 이벤트 규격</text>
  <text x="430" y="156" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">CheckoutUiState / CheckoutIntent</text>

  <rect x="312" y="182" width="236" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="430" y="204" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="700">상태 홀더 · 비즈니스 규칙</text>
  <text x="430" y="222" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">일반 Kotlin 생성자로만 의존성 받기</text>

  <rect x="312" y="246" width="236" height="52" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="430" y="268" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="700">외부 요청 인터페이스 (Port)</text>
  <text x="430" y="286" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">PaymentPort · CouponPort</text>

  <!-- Arrows -->
  <text x="275" y="186" text-anchor="middle" fill="var(--svg-blue)" font-size="16" font-weight="700">→</text>
  <text x="585" y="276" text-anchor="middle" fill="var(--svg-amber)" font-size="16" font-weight="700">←</text>

  <!-- Right: Driven Adapters -->
  <rect x="602" y="22" width="236" height="316" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="618" y="48" fill="var(--svg-amber)" font-size="14.5" font-weight="700">오른쪽: 포트에 끼우는 부품</text>

  <rect x="618" y="74" width="204" height="106" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-red)" stroke-width="1.3"/>
  <text x="632" y="98" fill="var(--svg-red)" font-size="13" font-weight="700">실제 운영 어댑터 (:app 연결)</text>
  <text x="632" y="120" fill="var(--text-color, #2f353d)" font-size="12">• Retrofit / OkHttp 결제 API</text>
  <text x="632" y="140" fill="var(--text-color, #2f353d)" font-size="12">• Room DB · 로그인 토큰 저장소</text>
  <text x="632" y="160" fill="var(--text-muted-color, #656d76)" font-size="11.5">빌드가 무겁고 인증 세션이 필요함</text>

  <rect x="618" y="198" width="204" height="118" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="632" y="222" fill="var(--svg-green)" font-size="13" font-weight="700">가짜 어댑터 (:sample 연결)</text>
  <text x="632" y="244" fill="var(--text-color, #2f353d)" font-size="12">• 메모리 안에서 즉시 응답 반환</text>
  <text x="632" y="264" fill="var(--text-color, #2f353d)" font-size="12">• 500 에러 · 타임아웃을 즉시 재현</text>
  <text x="632" y="284" fill="var(--text-color, #2f353d)" font-size="12">• 공통 테스트로 운영 동작과 맞춤</text>
</svg>
</div>
<figcaption>핵심 로직이 네트워크·DB 구현체 대신 인터페이스(Port)만 바라보면, 운영 앱·샘플앱·In-App MCP·단위 테스트가 똑같은 기능을 각자 가벼운 환경에서 바로 실행합니다.</figcaption>
</figure>

지금은 같은 비즈니스 로직을 불러서 깨우는 주체가 네 군데로 늘어났습니다.

- 운영 앱의 **Compose 화면**이 실제 사용자의 터치를 전달합니다.
- **피처 샘플앱**이 로그인과 앞단 화면을 전부 건너뛰고 원하는 화면만 바로 띄웁니다.
- **In-App MCP 도구**가 AI 에이전트의 명령을 받아 화면을 누르지 않고도 내부 기능을 직접 실행하거나 현재 상태를 읽어 갑니다.
- **JVM 단위 테스트**가 에뮬레이터를 켜지 않고도 상태 변화가 맞는지 빠르게 검사합니다.

오른쪽 부품도 마찬가지입니다. 에이전트에게 "결제 승인 응답이 2.5초 늦어져서 타임아웃이 났을 때 재시도 안내가 잘 뜨는지 봐줘"라고 시킨다고 해보죠. 실제 서버가 마침 타임아웃을 내줄 리는 없으니, 원하는 타이밍에 정확히 타임아웃을 돌려주는 가짜 부품(`Fake Adapter`)을 콘센트에 꽂을 수 있어야 합니다.

드디어 모바일에서도 양쪽 부품을 상황에 맞춰 갈아끼워야 할 현실적인 이유가 생긴 셈입니다.

## 샘플앱 하나 띄우려다 온갖 모듈이 딸려 올라오는 이유

여기서 아마 이런 의문이 드실 겁니다. "굳이 샘플앱이나 헥사고날까지 갈 것 없이, **Compose Preview**로 화면을 보거나 멀티모듈에서 **모듈 선택 도구(Gradle Spotlight 등)**만 쓰면 되지 않나?"

저도 처음에는 그렇게 생각해서 둘 다 직접 시험해 봤는데, 그것만으로는 메워지지 않는 빈틈이 꽤 컸습니다.

먼저 Compose Preview입니다. Android CLI(`1.1.17205650`)의 `android preview render` 명령으로 북마크 화면의 빈 상태 프리뷰(`EmptyStatePreview`)를 이미지로 뽑아 비교해 본 적이 있습니다. 일부러 북마크 삭제 로직을 망가뜨린 버전과 정상 버전의 프리뷰 이미지를 비교해 봤더니, 두 파일이 픽셀 하나 다르지 않고 완전히 똑같이 나왔습니다(파일 `SHA-256` 해시 일치).

생각해 보면 당연합니다. 프리뷰는 처음 넣어 준 상태 하나를 정지 화면으로 그릴 뿐입니다. 사용자가 삭제 버튼을 눌렀을 때 실제로 목록이 비워지는지, 에러가 났을 때 스낵바가 뜨고 다음 화면으로 넘어가는지는 실행해 보지 않죠. 상호작용과 화면 흐름까지 에이전트가 검증하려면 결국 실제로 움직이는 작은 앱이 필요합니다.

그렇다면 이미 기능별로 모듈을 나눠 둔 프로젝트에서 [Gradle Spotlight](https://github.com/joshfriend/spotlight) 같은 도구로 필요한 모듈만 골라 열면 해결될까요?

모듈을 나눴더라도 참조 방향이 정리되어 있지 않으면 샘플앱을 만드는 순간 곧바로 막힙니다. 흔히 볼 수 있는 결제 피처 모듈의 `build.gradle.kts`를 잠깐 보실까요?

```kotlin
// feature/checkout/build.gradle.kts (하위 기술 모듈을 직접 가져다 쓰는 경우)
dependencies {
    implementation(project(":core:ui"))
    implementation(project(":core:network"))   // OkHttp, Retrofit, 토큰 인터셉터
    implementation(project(":core:database"))  // Room DB와 전체 테이블 스키마
    implementation(project(":core:auth"))      // 로그인 세션 · 인증 관리
    implementation(project(":core:analytics")) // 외부 로그 수집 SDK
}
```

겉으로 보기엔 `:feature:checkout`이 독립된 모듈처럼 나뉘어 있습니다. 하지만 이 모듈 하나만 가져다 `:sample:checkout`이라는 작은 샘플앱을 만들려고 하면, `:feature:checkout`이 붙잡고 있는 `:core:network`, `:core:database`, `:core:auth`가 고구마 줄기처럼 줄줄이 딸려 올라옵니다(전이 의존성, Transitive Dependency).

결제 화면 하나만 빨리 띄워 보려고 샘플앱을 만들었는데, 앱을 켜자마자 Room DB 초기화가 돌고 로그인 세션이 없다며 튕기는 상황이 벌어집니다. 빌드해야 할 모듈 개수도 본래 앱과 별 차이가 없어지니 샘플앱을 만든 보람이 사라지죠. 폴더와 모듈만 나뉘어 있을 뿐 서로 강하게 묶여 있기 때문입니다.

## 의존성 화살표 뒤집기: 필요한 인터페이스(Port)를 피처 안에 두자

샘플앱이 정말 해당 기능만 가볍게 빌드하려면 `:feature:checkout`이 네트워크나 DB 모듈을 직접 쳐다보는 화살표를 끊어내야 합니다.

이때 흔히 겪는 또 다른 시행착오가 앱의 모든 인터페이스와 데이터 모델을 `:core:domain`이라는 거대한 모듈 하나에 다 몰아넣는 것입니다. 처음엔 깔끔해 보이지만 앱이 자라면 `:core:domain` 자체가 비대해져서, 결제와 아무 상관없는 프로필 모델 한 줄만 고쳐도 앱 전체 피처 모듈을 다시 컴파일하게 됩니다.

대신 여러 기능이 공통으로 쓰는 아주 기본적인 값 타입(`OrderId`, `Money` 정도)만 얇은 `:core:contract` 모듈에 두고, 결제 화면이 외부에 요청할 동작(`PaymentPort`)은 결제 피처 안에 직접 인터페이스로 적어 두면 훨씬 가벼워집니다.

```kotlin
// feature/checkout/src/main/kotlin/.../PaymentPort.kt
package com.example.checkout.port

import com.example.contract.Money
import com.example.contract.OrderId

// 결제 요청이 끝났을 때 나올 수 있는 결과를 미리 정해 둔 타입
sealed interface PaymentResult {
    data class Approved(val receiptId: String) : PaymentResult
    data object NetworkTimeout : PaymentResult
    data class Rejected(val reason: String) : PaymentResult
}

interface PaymentPort {
    suspend fun pay(orderId: OrderId, amount: Money): PaymentResult
}
```

결제 기능은 "누가 어떻게 통신하든 `OrderId`와 `Money`를 주면 `PaymentResult`만 돌려달라"고 선언만 해 두는 것입니다. 이렇게 바꾸면 `:feature:checkout`의 `build.gradle.kts`에서 무거운 기술 모듈들이 깔끔하게 빠집니다.

```kotlin
// feature/checkout/build.gradle.kts (Port로 의존성을 끊어낸 뒤)
dependencies {
    implementation(project(":core:contract"))     // 가벼운 순수 Kotlin 값 타입
    implementation(project(":core:designsystem")) // 공통 UI 컴포넌트
}
```

그러면 실제 서버 통신은 누가 할까요? Retrofit을 가진 `:data:payment` 모듈이 거꾸로 결제 피처의 포트를 바라보며 `PaymentPort`를 구현합니다. 의존성 화살표가 뒤집힌 덕분에, 이제 `:sample:checkout` 샘플앱은 네트워크 모듈이나 DB 모듈을 아예 불러오지 않고도 혼자서 가볍게 빌드됩니다.

## 피처 코드에서 @Inject를 빼면 샘플앱이 훨씬 가벼워진다

모듈 의존성을 끊어냈더라도 실무에서는 마지막 복병이 하나 더 남습니다. 바로 Hilt 같은 DI(의존성 주입) 프레임워크입니다.

습관처럼 피처 모듈의 상태 관리 클래스에 `@HiltViewModel`과 `@Inject`를 붙여 두면, 작은 샘플앱 하나를 만들 때도 `@HiltAndroidApp`을 세팅하고 KSP 코드 생성기를 돌리고 테스트용 바인딩 교체(`@TestInstallIn`)까지 맞춰 줘야 합니다. 빌드 시간도 다시 늘어나고, 에이전트에게 새 시나리오를 추가해 달라고 할 때마다 DI 그래프 에러를 잡느라 엉뚱한 시간을 쓰게 됩니다.

피처 안쪽 코드는 Hilt의 존재를 아예 모르게 만들고, 평범한 Kotlin 생성자로 필요한 포트만 받게 두면 이 번거로움이 한 번에 사라집니다.

```kotlin
// feature/checkout/src/main/kotlin/.../CheckoutStateHolder.kt (축약 예제)
package com.example.checkout

import com.example.checkout.port.PaymentPort
import com.example.checkout.port.PaymentResult
import com.example.contract.Money
import com.example.contract.OrderId
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

class CheckoutStateHolder(
    private val orderId: OrderId,
    private val amount: Money,
    private val paymentPort: PaymentPort,
) {
    private val _uiState = MutableStateFlow<CheckoutUiState>(CheckoutUiState.Ready(amount))
    val uiState: StateFlow<CheckoutUiState> = _uiState

    suspend fun onPayClick() {
        _uiState.value = CheckoutUiState.Loading
        _uiState.value = when (val result = paymentPort.pay(orderId, amount)) {
            is PaymentResult.Approved -> CheckoutUiState.Completed(result.receiptId)
            PaymentResult.NetworkTimeout -> CheckoutUiState.RetryableError("응답이 지연되었습니다.")
            is PaymentResult.Rejected -> CheckoutUiState.FatalError(result.reason)
        }
    }
}
```

코드 어디에도 `@Inject`가 없습니다. 실제 운영 앱(`:app`)에서는 바깥 조립 계층의 얇은 `@HiltViewModel` 래퍼가 진짜 서버 어댑터를 넣어 주고, 피처 샘플앱(`:sample:checkout`)에서는 Hilt 없이 `Activity`에서 일반 Kotlin 객체를 만들듯 가짜 어댑터를 바로 꽂아 줍니다.

```kotlin
// sample/checkout/src/main/kotlin/.../CheckoutSampleActivity.kt (축약 예제)
class CheckoutSampleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 실행할 때 넘겨준 옵션 하나로 성공·타임아웃·거절 상태를 즉시 선택
        val scenario = intent.getStringExtra("scenario") ?: "approved"
        val fakePort = FakePaymentAdapter(scenario = scenario)

        setContent {
            val holder = remember(scenario) {
                CheckoutStateHolder(
                    orderId = OrderId("ORD-2027-001"),
                    amount = Money(19_800),
                    paymentPort = fakePort,
                )
            }
            CheckoutScreen(stateHolder = holder)
        }
    }
}
```

이렇게 해 두면 AI 에이전트와 협업하는 흐름이 눈에 띄게 쾌적해집니다.

1. 에이전트가 읽고 고쳐야 할 파일이 `:feature:checkout`과 `:sample:checkout` 안의 몇 개로 확 줄어듭니다.
2. 로그인이나 테스트 계정 준비 없이 `adb shell am start -n ... --es scenario timeout` 명령 한 줄이면 타임아웃 재시도 화면이 에뮬레이터에 바로 뜹니다.
3. 여기에 `inapp-mcp` 디버그 서버까지 샘플앱에 가볍게 붙여 두면, 앱을 켠 채로 시나리오를 바꿔 가며 화면 트리와 내부 상태 값을 동시에 점검할 수도 있습니다.

## 범위를 좁혀 개발할 때 조심해야 할 두 가지 함정

물론 관심 범위를 피처 하나와 샘플앱으로 좁혀서 작업할 때 생기는 사각지대도 있습니다. 실제로 12개 모듈짜리 Android 샘플 프로젝트에 `Spotlight 1.8.0`을 적용해 실험해 보면서 놓치기 쉬운 함정 두 가지를 확인했습니다.

첫째는 **여러 기능이 함께 쓰는 공통 타입(`:core:contract`)을 고쳤을 때 다른 화면이 깨진 걸 모르고 넘어가는 문제**입니다.

결제 모듈과 샘플앱만 `Spotlight`로 켜 둔 상태에서 공통 주문 모델을 수정하고 전체 단위 테스트 명령을 돌렸더니, 빌드가 아무 에러 없이 성공(`종료 코드 0`)으로 끝났습니다. 아무 문제가 없어서가 아니었습니다. 같은 주문 모델을 쓰던 영수증 모듈이 내 작업 목록에서 빠져 있다 보니, Gradle이 영수증 모듈 테스트를 아예 건너뛰어 버린 것이죠. 같은 명령에 `-Pspotlight.enabled=false` 옵션을 주어 12개 모듈을 전부 읽게 하고 다시 돌리자 그제야 숨어 있던 영수증 모듈의 회귀 오류가 드러났습니다.

그래서 Android Studio에서 코드를 짜고 샘플앱을 반복 실행할 때는 필요한 모듈만 좁혀서 빠르게 움직이더라도, 작업을 마무리하는 터미널 검증 단계에서는 전체 모듈 그래프를 기준으로 영향받는 테스트가 빠짐없이 돌았는지 꼭 확인해야 합니다.

둘째는 **샘플앱의 가짜 어댑터(`FakePaymentAdapter`)와 실제 운영 어댑터의 동작이 점점 달라지는 문제**입니다.

예를 들어 실제 결제 서버 어댑터는 금액이 `0원`이면 에러를 던지는데, 샘플앱의 가짜 어댑터는 무조건 성공을 돌려주도록 단순하게 짜 두었다고 해보죠. 그러면 샘플앱에서는 아무리 잘 돌아가도 운영 앱에 합쳐진 뒤에 문제가 터집니다. 이 간극을 막으려면 `PaymentPort`가 지켜야 할 기본 약속(예: '0원 결제는 거절한다')을 JUnit 추상 테스트 클래스로 하나 만들어 두고, 가짜 어댑터 테스트와 실제 어댑터 테스트 양쪽에서 똑같이 상속받아 돌려 보는 장치를 두는 편이 안전합니다.

## 모든 화면에 다 적용할 필요는 없다

AI가 인터페이스와 어댑터 코드를 대신 빨리 짜 준다고 해서 앱의 모든 화면을 헥사고날과 샘플앱으로 감쌀 필요는 없습니다. 앞서 [AI 시대에 Android 코드 구조화가 더 중요해진 이유](/posts/why-code-structure-matters-in-the-ai-era/)에서 적었듯, 아무 역할도 하지 않는 껍데기 파일만 늘어나면 사람도 AI도 코드를 따라가기 피곤해집니다.

| 구분 | 헥사고날 + 피처 샘플앱이 빛을 발하는 곳 | 단순 구조 + Preview만으로 충분한 곳 |
| --- | --- | --- |
| **화면 성격** | 결제, 타이머 상태 머신, 다단계 온보딩, 실시간 편집기 | 약관 안내, 정적 프로필, 단순 설정 목록 |
| **진입 장벽** | 로그인·권한·특정 서버 상태가 준비되어야만 들어갈 수 있음 | 앞단 조건 없이 파라미터만 넘기면 바로 그릴 수 있음 |
| **예외 시나리오** | 타임아웃, 토큰 만료, 오프라인 복구 등 확인할 분기가 많음 | 단순 조회 위주이며 화면 상태가 두세 개 이하 |
| **권장 구성** | Port 인터페이스 분리 + 순수 생성자 주입 + 시나리오 샘플앱 | 단일 피처 모듈 + Compose Preview + 기본 단위 테스트 |

예전에는 모바일에서 헥사고날 아키텍처를 두고 "우리가 과연 Room이나 Retrofit을 다른 라이브러리로 바꿀 일이 있을까?"라는 기준으로만 손익을 따졌습니다. 그 질문만 놓고 보면 여전히 배보다 배꼽이 큰 설계처럼 느껴지기 쉽습니다.

하지만 AI 에이전트와 함께 개발하면서 기준이 바뀌었습니다. 지금 모바일에서 인터페이스(Port)로 경계를 가르고 프레임워크 어노테이션을 바깥으로 밀어내는 진짜 이유는 DB를 갈아끼우기 위해서가 아닙니다. **무거운 운영 앱과 변덕스러운 서버 환경을 잠시 떼어내고, 개발자와 에이전트가 몇 초 안에 원하는 상황을 띄워 눈으로 확인하는 피처 샘플앱을 만들기 위해서**입니다.

기존 프로젝트에 적용해 보고 싶다면 처음부터 전체 구조를 다 뜯어고칠 필요는 없습니다. 지금 앱에서 로그인 뒤에 깊숙이 숨어 있어 테스트할 때마다 가장 손이 많이 가는 핵심 화면 하나만 골라 `@Inject`를 걷어내고, 작은 `:sample` 앱으로 따로 띄워 보는 것부터 가볍게 시작해 보시기를 권합니다.

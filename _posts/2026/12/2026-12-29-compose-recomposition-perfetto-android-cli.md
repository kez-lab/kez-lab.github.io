---
layout: post
title: "[Android/Compose] 리컴포지션이 새는 화면을 Android CLI와 Perfetto로 고치고 실측하기"
display_title: "리컴포지션이 새는 Compose 화면을 Android CLI와 Perfetto로 고치고 실측하기"
heading_title: "리컴포지션이 새는 화면을 Android CLI와 Perfetto로 고치고 실측하기"
topic_label: "Android · Compose"
description: "50ms 타이머와 스크롤·카드 확장이 겹치는 Study Timer 샘플을 Android CLI jetpack-compose-performance로 고치고 Perfetto로 비용 차이를 실측합니다."
date: 2026-12-29T20:50:00+09:00
categories:
  - Android
related_posts:
  - /posts/android-apksim-multi-instance-benchmark/
  - /posts/android-cli-agent-workflow/
tags:
  - Android
  - Jetpack Compose
  - Recomposition
  - Perfetto
  - Android CLI
  - Performance
---

Jetpack Compose로 화면을 만들다 보면 겉으로는 멀쩡하게 돌아가는데 뒤에서 리컴포지션이 쉴 새 없이 도는 코드가 쉽게 쌓입니다.

타이머처럼 자주 바뀌는 값을 화면 맨 위에서 읽거나, 카드 하나를 펼쳤을 때 리스트 전체가 다시 그려지는 경우가 대표적이죠.

이럴 때 보통 Layout Inspector의 리컴포지션 숫자를 보면서 감으로 `@Immutable`을 붙이거나 `remember`를 덧대곤 했습니다. 숫자는 줄어든 것 같은데 실제로 메인 스레드 시간이 얼마나 줄었는지, 스크롤 버벅임이 정말 사라졌는지는 확인하지 못하고 넘어갈 때가 많았습니다.

마침 최근 업데이트된 Android CLI(`1.1.17205650`)에 [Google 공식 **`jetpack-compose-performance`** 스킬](https://developer.android.com/blog/posts/jetpack-compose-performance-skill-ai-agent)과 Perfetto 기반의 [**`android profiler systemtrace`** 프로파일링 기능](https://developer.android.com/blog/posts/android-cli-skills-compose-previews-crashlytics-profiling)이 함께 들어왔습니다.

실제로 얼마나 효과가 있는지 눈과 숫자로 확인해보고 싶어서, 리컴포지션이 비효율적으로 터지도록 설계한 **Study Timer** 샘플 앱을 먼저 만들었습니다. 그다음 Android CLI 스킬의 기준대로 코드를 고치고, Perfetto 시스템 트레이스로 전후 차이를 재봤습니다.

결과가 어떻게 달라졌는지 비교 영상부터 먼저 보시죠.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline style="width:100%;max-width:620px;aspect-ratio:1120/1336;height:auto;" poster="{{ '/assets/img/compose-perf-study-timer/before-vs-after-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}">Before/After 비교 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">같은 19초 시나리오를 실행한 Before(좌)와 After(우). 각 구역 오른쪽 위의 숫자가 누적 리컴포지션 횟수입니다.</figcaption>
</figure>

두 화면은 기능도 같고 돌아가는 애니메이션도 똑같습니다.

그런데 10.7초 지점을 보면 왼쪽(Before)은 타이머가 흐르고 스크롤을 내렸을 뿐인데 상단 헤더(`#692`), 버튼(`#195`), 입력창(`#692`), 우측 하단 FAB(`#12`)까지 화면 전체가 붉게 치솟습니다.

반면 오른쪽(After)은 같은 시점에 헤더 `#1`, 버튼 `#3`, 입력창 `#6`, FAB `#1`에 머뭅니다. 사용자가 실제로 누르거나 입력한 영역만 딱 그 횟수만큼 다시 그려진 것이죠.

(영상에 보이는 리컴포지션 배지는 눈으로 범위를 확인하기 위해 녹화할 때만 켠 오버레이입니다. 뒤에서 다룰 Perfetto 수치는 이 오버레이를 완전히 끈 순수 `release` 빌드에서 따로 측정했습니다.)

---

## 1. 실험용 Study Timer 화면은 어떻게 생겼을까?

코드를 보기 전에 이 화면이 어떤 구역들로 이루어져 있는지부터 짚어보겠습니다. 한 화면 안에 실무에서 리컴포지션 실수가 자주 나오는 UI 요소 네 가지를 위에서 아래로 배치했습니다.

1. **타이머 헤더 (`TimerHeroSection`)**: 50ms마다 숫자가 올라가는 타이머, 원형 진행 링, 깜박이는 상태 점
2. **조작 버튼과 팝업 (`TimerControlBar`)**: 시작·초기화·저장 버튼, 시간 프리셋 칩 4개, 정보 버튼 아래 뜨는 플로팅 팁 팝업과 설정 `Dialog`
3. **목표 입력창과 에러 배너 (`GoalInputAndErrorSection`)**: 글자 수나 특수문자 조건이 틀리면 좌우로 흔들리며 뜨는 경고 배너
4. **확장형 세션 리스트 (`LazyColumn`)**: 탭하면 체크리스트와 메모가 펼쳐지는 학습 카드 48개(`ExpandableSessionCard`)와 맨 위로 가는 FAB

최적화 전과 후에 이 네 구역으로 상태가 흘러가는 구조가 어떻게 바뀌었는지 그림으로 보면 훨씬 단순합니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="arch-svg" viewBox="0 0 860 390" role="img" aria-label="루트 컴포저블이 모든 고빈도 상태를 읽어 하위 4개 구역 전체를 재실행하던 Before 구조와, 말단 구독 및 Layout·Draw 단계로 격리한 After 구조를 비교한 도식" style="width:100%;min-width:660px;height:auto;display:block;">
  <style>
    .arch-svg { --svg-red: #b91c1c; --svg-green: #047857; --svg-amber: #b45309; }
    @media (prefers-color-scheme: dark) {
      html:not([data-mode="light"]) .arch-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; }
    }
    html[data-mode="dark"] .arch-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; }
  </style>
  <rect x="4" y="4" width="852" height="382" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>

  <!-- Left: Before -->
  <rect x="20" y="20" width="400" height="350" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-red)" stroke-width="1.4"/>
  <text x="38" y="48" fill="var(--svg-red)" font-size="15" font-weight="700">Before: 루트가 고빈도 상태를 전부 읽는 구조</text>
  <rect x="38" y="64" width="364" height="62" rx="9" fill="var(--card-bg, #ffffff)" stroke="var(--svg-red)" stroke-width="1.5"/>
  <text x="52" y="88" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">StudyTimerScreen (루트)</text>
  <text x="388" y="88" text-anchor="end" fill="var(--svg-red)" font-size="13" font-weight="700">1,018회</text>
  <text x="52" y="111" fill="var(--text-muted-color, #656d76)" font-size="12">50ms 타이머 + 60fps 펄스 + 스크롤 오프셋을 한꺼번에 읽음</text>

  <text x="220" y="147" text-anchor="middle" fill="var(--svg-red)" font-size="12" font-weight="700">▼ 매 틱·매 스크롤마다 하위 구역 전체 재실행</text>

  <rect x="38" y="160" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="185" fill="var(--text-color, #2f353d)" font-size="12.5">① 타이머 헤더 · 원형 링 (Canvas 매번 할당)</text>
  <text x="388" y="185" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">1,018회</text>

  <rect x="38" y="208" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="233" fill="var(--text-color, #2f353d)" font-size="12.5">② 버튼 · 프리셋(LazyRow) · 좌표 추적 팝업</text>
  <text x="388" y="233" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">321회</text>

  <rect x="38" y="256" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="281" fill="var(--text-color, #2f353d)" font-size="12.5">③ 목표 입력창 · 에러 배너 (Backwards Write)</text>
  <text x="388" y="281" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">1,018회</text>

  <rect x="38" y="304" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="329" fill="var(--text-color, #2f353d)" font-size="12.5">④ LazyColumn 카드 48개 (key 없음 · composed)</text>
  <text x="388" y="329" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">1,138회</text>

  <!-- Right: After -->
  <rect x="440" y="20" width="400" height="350" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="458" y="48" fill="var(--svg-green)" font-size="15" font-weight="700">After: 말단 구독과 Layout · Draw 단계로 격리</text>
  <rect x="458" y="64" width="364" height="62" rx="9" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="472" y="88" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">StudyTimerScreen (루트)</text>
  <text x="808" y="88" text-anchor="end" fill="var(--svg-green)" font-size="13" font-weight="700">11회</text>
  <text x="472" y="111" fill="var(--text-muted-color, #656d76)" font-size="12">저빈도 상태만 유지 · 50ms 타이머 StateFlow 분리</text>

  <text x="640" y="147" text-anchor="middle" fill="var(--svg-green)" font-size="12" font-weight="700">▼ 값이 바뀐 말단 컴포넌트와 그리기 단계만 갱신</text>

  <rect x="458" y="160" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="185" fill="var(--text-color, #2f353d)" font-size="12.5">① 원형 링 · 점 → drawWithCache / graphicsLayer</text>
  <text x="808" y="185" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">링 1회</text>

  <rect x="458" y="208" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="233" fill="var(--text-color, #2f353d)" font-size="12.5">② 버튼(Row) · 앵커 Popup → 탭할 때만 실행</text>
  <text x="808" y="233" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">2회</text>

  <rect x="458" y="256" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="281" fill="var(--text-color, #2f353d)" font-size="12.5">③ 입력 검증 → computedStateOf · Layout offset</text>
  <text x="808" y="281" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">5회</text>

  <rect x="458" y="304" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="329" fill="var(--text-color, #2f353d)" font-size="12.5">④ LazyColumn → key + 카드별 구독 + Modifier.Node</text>
  <text x="808" y="329" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">71회</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">Before는 루트 컴포저블이 1,018번 돌면서 하위 4개 구역을 매번 끌고 들어가지만, After는 루트 호출을 11회로 줄이고 각 구역을 독립시켰습니다.</figcaption>
</figure>

코드 점검과 트레이스 수집에는 Android CLI가 제공하는 공식 스킬 두 개를 설치해 썼습니다.

```bash
android skills add jetpack-compose-performance
android skills add android-profiler
```

---

## 2. `jetpack-compose-performance`로 코드 고치기

`jetpack-compose-performance` 스킬은 상태·스냅샷, 레이아웃, Lazy 리스트, 애니메이션, 이펙트, 그래픽, `Modifier.Node`까지 일곱 가지 기준으로 코드를 점검합니다.

핵심 원리는 크게 네 가지로 요약됩니다.

### 2-1. 50ms 타이머와 애니메이션은 루트에서 내리고 그리기 단계로 미룬다

Before에서 화면 전체를 가장 심하게 흔들었던 범인은 루트 컴포저블인 `StudyTimerScreen`이었습니다.

`ViewModel`이 50ms마다 바뀌는 `elapsedMillis`를 거대한 `StudyTimerUiState` 하나에 넣어 매번 `copy()`로 내보냈고, 루트 컴포저블이 그 상태와 60fps 무한 애니메이션, 픽셀 단위 스크롤 오프셋을 맨 위에서 한꺼번에 읽고 있었습니다.

```kotlin
// Before: 루트 컴포저블에서 고빈도 상태를 전부 읽고 매번 필터링까지 실행
val uiState by viewModel.uiState.collectAsState()
val showScrollToTop = listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 120
val pulseAlpha by infiniteTransition.animateFloat(...)

val dateFormatter = SimpleDateFormat("MM/dd HH:mm", Locale.KOREA)
val filteredSessions = uiState.sessions.filter { ... }.sortedWith(...)
```

이러면 타이머를 켜지 않은 대기 상태에서도 `pulseAlpha` 애니메이션 때문에 루트 컴포저블이 초당 60번씩 다시 실행됩니다. 타이머가 돌기 시작하면 매번 `SimpleDateFormat`을 새로 만들고 48개 리스트를 필터링·정렬하는 코드까지 반복되죠.

이를 해결하려고 두 가지를 바꿨습니다.

먼저 `ViewModel`에서 자주 바뀌는 `elapsedMillis: StateFlow<Long>`을 별도 스트림으로 분리했습니다. 루트는 이 값을 읽지 않고, 실제로 시간 숫자를 찍는 `TimerClockDigits`와 원형 링 `TimerProgressRing`만 이 스트림을 구독합니다.

그다음 Compose의 한 프레임 3단계(**Composition → Layout → Draw**) 중 가장 마지막인 **Draw 단계**에서만 상태를 읽도록 미뤘습니다.

```kotlin
// After: 그라디언트와 눈금 Path는 캐시하고, 50ms 타이머 값은 onDrawBehind에서만 읽음
Box(
    contentAlignment = Alignment.Center,
    modifier = Modifier
        .size(96.dp)
        .drawWithCache {
            val sweepBrush = Brush.sweepGradient(
                listOf(Color(0xFF3949AB), Color(0xFF00897B), Color(0xFF3949AB))
            )
            val tickPath = buildClockTicksPath(size, strokeWidth)
            onDrawBehind {
                val progress = ((elapsedState.value % totalTargetMillis).toFloat() / totalTargetMillis)
                    .coerceIn(0f, 1f)
                drawCircle(color = Color(0xFFE2E8F0), style = trackStroke)
                drawArc(
                    brush = sweepBrush,
                    startAngle = -90f,
                    sweepAngle = (progress * 360f).coerceAtLeast(6f),
                    useCenter = false,
                    style = arcStroke,
                )
                drawPath(tickPath, color = Color(0xFF94A3B8), style = tickStroke)
            }
        },
)
```

`elapsedState.value`를 `onDrawBehind` 블록 안에서만 읽으면 50ms마다 시간이 바뀌어도 Composition과 Layout은 아예 건너뛰고 화면만 다시 그립니다.

같은 원리로 깜박이는 상태 점과 스크롤 헤더 그림자는 `Modifier.graphicsLayer { ... }`로 넘겼고, 4개뿐인 프리셋 칩에 불필요하게 쓰던 `LazyRow`도 일반 `Row`로 내렸습니다.

### 2-2. 컴포지션 중 상태 덮어쓰기를 없애고 `computedStateOf`를 쓴다

목표 입력창과 에러 배너에는 실무에서 무심코 넣기 쉬운 [Backwards Write](https://developer.android.com/develop/ui/compose/performance/backwards-write)가 들어 있었습니다.

한 프레임의 컴포지션 도중에 이미 읽은 상태 값을 그 자리에서 다시 덮어쓰는 패턴입니다.

```kotlin
// Before: 컴포지션 본문에서 방금 읽은 상태를 곧바로 다시 수정함 (Read -> Write)
val displayedValidationCount = validationEventCount
if (goalValidationError != lastObservedError) {
    lastObservedError = goalValidationError
    if (goalValidationError != null) {
        validationEventCount = displayedValidationCount + 1
    }
}

Surface(modifier = Modifier.offset(x = shakeOffsetDp.dp)) {
    Icon(..., modifier = Modifier.alpha(pulseAlpha))
}
```

이미 읽힌 `validationEventCount`를 컴포지션 중에 바꾸면 Compose는 방금 그린 결과가 낡았다고 판단해 곧바로 다음 리컴포지션을 또 예약합니다. 여기에 좌우 흔들림(`Modifier.offset(Dp)`)과 아이콘 깜박임(`Modifier.alpha(Float)`)까지 매 프레임 컴포지션을 깨우고 있었습니다.

수정할 때는 검증 카운트 증가 로직을 `ViewModel`의 입력·저장 이벤트 함수로 옮겨 컴포지션 중 상태 쓰기를 완전히 걷어냈습니다. 흔들림 이동은 람다 버전인 `Modifier.offset { IntOffset(...) }`로 Layout 단계에, 아이콘 투명도는 `graphicsLayer`로 Draw 단계에 미뤘습니다.

그리고 스크롤 위치에 따라 맨 위로 가기 FAB를 보여줄지 결정하는 조건식에는 Compose 1.13에 새로 추가된 **`computedStateOf`**를 적용했습니다.

```kotlin
// After (Compose 1.13+): 스크롤 인덱스가 0을 넘나들 때만 리컴포지션 발생
val showScrollToTop by remember(listState) {
    computedStateOf { listState.firstVisibleItemIndex > 0 }
}
```

기존에 많이 쓰던 `derivedStateOf`와는 결과를 캐시하는 방식에서 차이가 납니다.

| 구분 | `computedStateOf` (Compose 1.13+) | `derivedStateOf` |
| --- | --- | --- |
| 계산 시점 | 값을 캐시하지 않고 **읽힐 때마다** 식을 다시 계산 | 결과를 캐시해 두고 의존 상태가 바뀔 때만 재계산 |
| 무효화 비용 | 캐시 초기화·갱신 과정이 없어 **매우 가벼움** | 입력이 자주 바뀔수록 캐시 무효화·스냅샷 갱신 비용 발생 |
| 잘 맞는 곳 | `scrollOffset > 0`처럼 계산이 가볍고 패스당 1~2번만 읽는 조건식 | 리스트 필터링·정렬처럼 계산이 무겁거나 한 패스에서 여러 번 읽는 값 |

짧은 조건 비교 하나 때문에 무거운 캐시 장부를 관리할 필요가 없으니, 스크롤 기반 버튼 노출이나 간단한 입력 검증에는 `computedStateOf`가 훨씬 가볍게 동작합니다.

### 2-3. 팝업과 `LazyColumn` 카드는 변경된 항목만 반응하게 격리한다

정보 버튼 아래 뜨는 플로팅 팁 팝업은 원래 `Modifier.onGloballyPositioned`로 버튼 좌표를 `MutableState<IntOffset>`에 담아 루트에 띄우고 있었습니다. 레이아웃이 끝난 뒤 상태가 갱신되니 팝업이 한 프레임 늦게 뜨고 불필요한 리컴포지션도 따라옵니다.

이 코드는 버튼과 같은 `Box` 안에 `Popup(alignment = Alignment.TopEnd, offset = ...)`을 직접 배치해 좌표 추적 상태 자체를 없앴습니다.

그다음 가장 큰 병목이 몰려 있던 48개 학습 세션 리스트(`LazyColumn`)는 세 단계로 정리했습니다.

**첫째, 리스트 `key` 지정과 펼침 상태 구독 좁히기입니다.**

Before에서는 `items(filteredSessions)`에 `key`가 없었고, 펼침 여부를 `mutableStateListOf<Long>()` 하나에 담아 리스트 블록 안에서 `expandedIds.contains(session.id)`로 바로 읽었습니다. 이러면 카드 하나만 펼쳐도 화면에 보이는 형제 카드들이 전부 무효화됩니다.

After에서는 `itemsIndexed`에 고유 `key`와 `contentType`을 주고, 각 카드가 **자기 ID의 펼침 여부가 바뀔 때만** 반응하도록 구독을 가뒀습니다.

```kotlin
// After: 불변 Set<Long>과 카드별 computedStateOf로 형제 카드의 리컴포지션을 차단
var expandedIds by remember { mutableStateOf(emptySet<Long>()) }

LazyColumn(state = listState) {
    itemsIndexed(
        items = filteredSessions,
        key = { _, session -> session.id },
        contentType = { _, session -> session.type },
    ) { index, session ->
        ExpandableSessionCard(
            index = index,
            session = session,
            isExpandedProvider = { expandedIds.contains(session.id) },
            ...
        )
    }
}

// ExpandableSessionCard 내부: 내 카드의 펼침 상태가 달라질 때만 본문 갱신
val isExpanded by remember(session.id, isExpandedProvider) {
    computedStateOf { isExpandedProvider() }
}
```

**둘째, 카드마다 붙어 있던 [`Modifier.composed`](https://developer.android.com/develop/ui/compose/custom-modifiers-node)를 [`Modifier.Node`](https://developer.android.com/develop/ui/compose/custom-modifiers#implement-custom)로 교체했습니다.**

`Modifier.composed`는 스킵이 불가능해 아이템이 보일 때마다 매번 서브컴포지션을 일으킵니다. 카드 왼쪽 강조선과 테두리를 그리던 코드를 `DrawModifierNode`로 바꾸니 서브컴포지션 비용이 아예 `0`이 됐습니다.

```kotlin
// After: Modifier.Node로 서브컴포지션을 없애고 Draw 단계에서만 테두리 갱신
private class StudyCardAccentNode(
    var accentColor: Color,
    var isExpandedProvider: () -> Boolean,
) : DrawModifierNode, Modifier.Node() {
    override fun ContentDrawScope.draw() {
        drawContent()
        val isExpanded = isExpandedProvider()
        val borderColor = if (isExpanded) accentColor else accentColor.copy(alpha = 0.25f)
        val strokePx = (if (isExpanded) 2.dp else 1.dp).toPx()
        drawRoundRect(
            color = borderColor,
            cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),
            style = Stroke(width = strokePx),
        )
    }
}
```

**셋째, 스크롤 프리페치 시점의 불필요한 코루틴과 레이아웃 래퍼를 걷어냈습니다.**

카드마다 들어 있던 `BoxWithConstraints`를 제거하고, 카드 노출 시간을 재려고 띄우던 `LaunchedEffect(session.id)`는 코루틴 생성 비용이 없는 `Modifier.onVisibilityChanged(minFractionVisible = 0.5f, minDurationMs = 500L)`로 대체했습니다.

### 2-4. 왜 `ImmutableList`와 `@Immutable`은 하나도 추가하지 않았을까?

리팩터링 전에는 세션 모델 안의 `List<String>`이나 화면 상태의 `List<StudySessionItem>`을 `ImmutableList`로 바꾸고 `@Immutable`을 붙여야 할 거라 생각했습니다. 예전 Compose 최적화에서는 거의 기본 공식처럼 쓰던 방법이기 때문입니다.

그런데 최신 `jetpack-compose-performance` 스킬의 기준은 달랐습니다.

[Strong Skipping Mode](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)가 기본으로 켜진 지금의 Compose 컴파일러는 일반 `kotlin.collections.List` 같은 불안정(unstable) 파라미터도 **인스턴스 참조 비교(`===`, `O(1)`)**만으로 빠르게 스킵합니다.

오히려 큰 리스트 모델에 `@Immutable`을 붙이거나 `ImmutableList`로 감싸면 무슨 일이 생길까요? 컴파일러가 참조 비교 대신 구조적 동등성 검사(`.equals()`)를 호출하면서, 비교할 때마다 리스트 원소를 하나씩 순회하는 `O(N)` 비용이 생깁니다.

물론 이미 작은 컴포넌트에 붙어 있는 기존 어노테이션을 일부러 떼어낼 필요까지는 없습니다. 다만 `LazyColumn`에 넘기는 큰 리스트를 최적화하겠다며 새로 `ImmutableList`를 도입하는 건 이제 득보다 실이 되기 쉽습니다.

이번 After 코드에도 `@Immutable`, `@Stable`, `ImmutableList`는 한 줄도 넣지 않았습니다.

---

## 3. Android CLI와 Perfetto로 직접 실측하기

코드를 다 고쳤으니 실제로 얼마나 빨라졌는지 숫자로 확인할 차례입니다.

측정 환경은 `Pixel_9` 에뮬레이터(API 36, ARM64)에 `isDebuggable = false`와 `<profileable android:shell="true" />`을 켠 `release` 빌드로 맞췄습니다. 타이머 시작, 에러 입력, 검색 필터, 팝업·다이얼로그 열기, 카드 확장·축소, 빠른 4회 플링 스크롤까지 약 19초 동안 똑같은 자동화 스크립트를 돌렸습니다.

### 3-1. 측정할 때 주의해야 할 두 가지 함정

`android profiler systemtrace`를 처음 돌릴 때 두 가지를 먼저 해결해야 정상적인 숫자가 나왔습니다.

1. **`runtime-tracing 1.13+` 버전 조건**: `android create` 기본 템플릿에 들어 있는 구형 Compose BOM(`2026.03.01`)에서는 `compose.composition` 옵션이 지원되지 않고 드롭됩니다. Compose BOM을 `2026.12.00`(`androidx.compose.runtime:runtime-tracing:1.13.1`, AGP `9.1.0`, `compileSdk 37`)으로 올려야 컴포저블 이름별 슬라이스가 정상 기록됩니다.
2. **계측 오버헤드 분리 (2회 측정)**: `--enable=compose`를 통째로 켜면 세부 추적(`compose.recomposition`)까지 활성화되어 Before 트레이스 파일 하나가 **159 MB**로 불어나고 프레임 시간이 비정상적으로 왜곡됩니다.

그래서 아래처럼 **프레임·CPU 측정용 순수 트레이스**와 **컴포저블 호출 횟수 집계용 트레이스**를 분리해 기록했습니다.

```bash
# 1) 프레임·CPU·쟁크 측정 (계측 부하 없이 그래픽 프리셋만 사용)
android profiler systemtrace prepare --device=emulator-5554 \
  --package=com.example.studytimer --preset=graphics --launch --session=run_pure
android profiler systemtrace start --device=emulator-5554 --session=run_pure --output=pure.perfetto-trace
./run_scenario.sh
android profiler systemtrace stop --device=emulator-5554 --session=run_pure

# 2) 컴포저블 함수별 실행 횟수 집계 (compose.composition만 선택 활성화)
android profiler systemtrace prepare --device=emulator-5554 \
  --package=com.example.studytimer --preset=graphics \
  --enable=compose.composition --launch --session=run_comp
```

### 3-2. 컴포저블 호출 횟수는 얼마나 줄었나?

먼저 두 번째 트레이스(`--enable=compose.composition`)를 `Perfetto v59.1 trace_processor`로 조회한 컴포저블별 실행 횟수입니다. 앞에서 그림으로 봤던 네 구역의 호출이 그대로 줄어든 것을 확인할 수 있습니다.

| 컴포저블 | Before 실행 횟수 (누적 시간) | After 실행 횟수 (누적 시간) | 감소율 |
| --- | ---: | ---: | ---: |
| `StudyTimerScreen` (루트) | `1,018회` (`750.45 ms`) | `11회` (`32.87 ms`) | **-98.9%** |
| `TimerHeroSection` (타이머 헤더) | `1,018회` (`213.22 ms`) | `4회` (`4.19 ms`) | **-99.6%** |
| `TimerProgressRing` (원형 링) | 매 틱 `Canvas` 재할당 | `1회` (이후 Draw만 실행) | **Draw 격리** |
| `TimerControlBar` (버튼·프리셋) | `321회` (`51.03 ms`) | `2회` (`2.03 ms`) | **-99.4%** |
| `GoalInputAndErrorSection` (입력·에러) | `1,018회` (`129.15 ms`) | `5회` (`18.95 ms`) | **-99.5%** |
| `ErrorStatusBanner` (에러 배너) | `164회` (`22.64 ms`) | `4회` (`5.37 ms`) | **-97.6%** |
| `FloatingTipPopup` / `SettingsGoalDialog` | `62회` / `25회` | `1회` / `1회` | **-98.4% / -96.0%** |
| `ExpandableSessionCard` (리스트 카드) | `1,138회` (`114.18 ms`) | `71회` (`64.53 ms`, 화면 진입 시만) | **-93.8%** |
| `studyCardAccent` (`Modifier.composed`) | `1,138회` | `0회` (`Modifier.Node` 전환) | **-100%** |

### 3-3. 메인 스레드 CPU와 프레임 지연은 얼마나 개선됐나?

그렇다면 호출 횟수가 줄어든 만큼 실제 프레임과 CPU 시간도 좋아졌을까요? 계측 오버헤드를 뺀 첫 번째 순수 트레이스(`--preset=graphics`, 버퍼 유실 `0`) 결과입니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="perf-svg" viewBox="0 0 860 360" role="img" aria-label="Before와 After의 Perfetto 주요 지표 감소 폭을 보여주는 가로 막대 차트" style="width:100%;min-width:660px;height:auto;display:block;">
  <style>
    .perf-svg { --svg-red: #b91c1c; --svg-green: #047857; --svg-amber: #b45309; --bar-bg: #e5e7eb; }
    @media (prefers-color-scheme: dark) {
      html:not([data-mode="light"]) .perf-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --bar-bg: #334155; }
    }
    html[data-mode="dark"] .perf-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --bar-bg: #334155; }
  </style>
  <rect x="4" y="4" width="852" height="352" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <text x="28" y="38" fill="var(--heading-color, #1f2328)" font-size="16" font-weight="700">Perfetto 순수 시스템 트레이스 비교 (Pixel 9 AVD · Release · ~19s)</text>
  <rect x="612" y="24" width="12" height="12" rx="3" fill="var(--svg-red)"/>
  <text x="630" y="35" fill="var(--text-color, #334155)" font-size="12.5">Before</text>
  <rect x="698" y="24" width="12" height="12" rx="3" fill="var(--svg-green)"/>
  <text x="716" y="35" fill="var(--text-color, #334155)" font-size="12.5">After (최적화 후)</text>

  <!-- Row 1: Recomposer:recompose -->
  <text x="28" y="78" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">Recomposer:recompose</text>
  <rect x="235" y="64" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="64" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="76" fill="var(--svg-red)" font-size="12" font-weight="700">1,336.7 ms</text>
  <rect x="235" y="83" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="83" width="105" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="350" y="95" fill="var(--svg-green)" font-size="12" font-weight="700">305.0 ms (-77.2%)</text>

  <!-- Row 2: Compose:recompose count -->
  <text x="28" y="138" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">Compose:recompose 횟수</text>
  <rect x="235" y="124" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="124" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="136" fill="var(--svg-red)" font-size="12" font-weight="700">9,297회</text>
  <rect x="235" y="143" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="143" width="43" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="288" y="155" fill="var(--svg-green)" font-size="12" font-weight="700">862회 (-90.7%)</text>

  <!-- Row 3: Main thread CPU -->
  <text x="28" y="198" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">메인 스레드 CPU 시간</text>
  <rect x="235" y="184" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="184" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="196" fill="var(--svg-red)" font-size="12" font-weight="700">3,024.2 ms</text>
  <rect x="235" y="203" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="203" width="281" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="526" y="215" fill="var(--svg-green)" font-size="12" font-weight="700">1,846.2 ms (-39.0%)</text>

  <!-- Row 4: P99 Frame Duration -->
  <text x="28" y="258" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">P99 프레임 시간</text>
  <rect x="235" y="244" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="244" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="256" fill="var(--svg-red)" font-size="12" font-weight="700">59.31 ms</text>
  <rect x="235" y="263" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="263" width="279" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="524" y="275" fill="var(--svg-green)" font-size="12" font-weight="700">36.00 ms (-39.3%)</text>

  <!-- Row 5: App Deadline Missed -->
  <text x="28" y="318" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">App Deadline Missed</text>
  <rect x="235" y="304" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="304" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="316" fill="var(--svg-red)" font-size="12" font-weight="700">12 프레임 (최대 102.2ms)</text>
  <rect x="235" y="323" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="323" width="192" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="437" y="335" fill="var(--svg-green)" font-size="12" font-weight="700">5 프레임 (-58.3% · 최대 44.6ms)</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">리컴포지션 호출이 90.7% 줄면서 메인 스레드 CPU 점유 시간이 1.18초 절감됐고, P99 프레임 시간도 59.31 ms에서 36.00 ms로 내려갔습니다.</figcaption>
</figure>

세부 단계별 수치를 함께 보면 어디서 시간이 아껴졌는지 더 분명해집니다.

| Perfetto 지표 (`--preset=graphics`) | Before | After | 변화 |
| --- | ---: | ---: | ---: |
| `Recomposer:recompose` 누적 시간 | `1,336.74 ms` | `305.02 ms` | **-77.2% (4.38배 단축)** |
| `AndroidOwner:measureAndLayout` 호출 / 누적 | `1,077회` (`678.39 ms`) | `534회` (`503.32 ms`) | **-50.4% 호출 감소** |
| `Record View#draw()` 누적 / 최대 | `787.18 ms` (최대 `29.34 ms`) | `591.62 ms` (최대 `18.39 ms`) | **-24.8% / 최대 -37.3%** |
| `compose:lazy:prefetch:measure` 누적 | `44.11 ms` (최대 `2.13 ms`) | `19.38 ms` (최대 `0.96 ms`) | **-56.1% 단축** |
| 메인 스레드 CPU / RenderThread CPU | `3,024.2 ms` / `5,457.6 ms` | `1,846.2 ms` / `5,760.1 ms` | **메인 스레드만 -39.0%** |

마지막 줄의 **메인 스레드 vs RenderThread CPU 시간**이 꽤 흥미롭습니다.

화면에 그려지는 애니메이션(60fps 상태 점, 20Hz 원형 링, 스크롤 카드)은 전후가 똑같기 때문에 GPU와 RenderThread가 실제로 색칠하는 일감(`~5.5초`)은 거의 그대로입니다. 대신 그 그림을 준비하느라 메인 스레드에서 낭비하던 Composition·Layout·Draw 기록 시간만 `1.18초` 걷어낸 것입니다.

### 3-4. 스크롤 버벅임은 사라졌는데 남은 5프레임 쟁크는 뭘까?

`App Deadline Missed`(앱 원인 프레임 지연)가 12프레임에서 5프레임으로 줄었는데, 남은 5프레임은 언제 발생했는지 Perfetto SQL로 시점을 찍어봤습니다.

```sql
INCLUDE PERFETTO MODULE android.frames.timeline;
SELECT ROUND((f.ts - (SELECT start_ts FROM trace_bounds))/1e9, 2) AS rel_s,
       ROUND(f.dur/1e6, 2) AS frame_ms, a.jank_type
FROM android_frames AS f
JOIN actual_frame_timeline_slice AS a ON f.actual_frame_timeline_id = a.id
WHERE f.process_name = 'com.example.studytimer'
  AND a.jank_type GLOB '*App Deadline Missed*'
ORDER BY f.dur DESC;
```

Before의 12개 지연 프레임 중 **10개**는 카드를 펼치며 빠르게 스크롤하던 **9.0초~10.0초 구간**에 연속으로 몰려 있었습니다(최대 `102.15 ms`). 스크롤 도중 `Modifier.composed`, `BoxWithConstraints`, 50ms 타이머 리컴포지션이 한꺼번에 겹치며 화면이 눈에 띄게 끊겼던 구간입니다.

After에서는 이 **스크롤·확장 구간의 쟁크가 0건**으로 완전히 사라졌습니다.

남아 있던 5프레임(최대 `44.63 ms`)은 모두 소프트 키보드(IME)가 열리고 닫히며 창 크기가 조절되는 시점(3~5초)과, 설정 `Dialog`의 새 윈도우가 처음 뜨는 순간(10.34초)에 발생한 시스템 윈도우 전환 비용이었습니다.

---

## 4. 직접 고치고 재보면서 달라진 점검 순서

예전에는 Compose 화면이 버벅이면 데이터 클래스에 `@Immutable`이 빠졌는지부터 찾곤 했습니다. 이번에 Android CLI의 `jetpack-compose-performance` 스킬과 Perfetto 트레이스를 한 흐름으로 돌려보니 손대야 할 우선순위가 훨씬 명확해졌습니다.

1. **루트에서 고빈도 상태 떼어내기**: 타이머, 스크롤 오프셋, 무한 애니메이션이 화면 상단 컴포저블에 걸려 있는지 가장 먼저 봅니다.
2. **단계 미루기 (Composition → Layout → Draw)**: 위치 이동은 `Modifier.offset { ... }`으로, 투명도·회전·진행 링 그리기는 `graphicsLayer`와 `drawWithCache`로 밀어 컴포지션 자체를 건너뜁니다.
3. **Lazy 리스트 구독 격리와 `Modifier.Node`**: `key`/`contentType`을 챙기고, 아이템 펼침이나 선택 상태는 카드 안쪽 `computedStateOf`로 좁혀 형제 아이템이 같이 도는 일을 막습니다.
4. **Perfetto는 2회 분리 측정**: 프레임 시간은 `--preset=graphics` 순수 트레이스로, 함수별 호출 횟수는 `--enable=compose.composition`으로 나눠 찍어야 계측 왜곡에 속지 않습니다.

다음에는 같은 샘플 앱에 Baseline Profile까지 얹어볼 생각입니다. 리컴포지션 최적화만으로는 남아 있던 키보드 노출과 다이얼로그 첫 생성 구간의 5프레임(`35~44 ms`)이 초기 JIT 컴파일 비용까지 덜어냈을 때 어디까지 줄어드는지도 같이 비교해볼 만합니다.

## 참고 자료

- [Catching Jetpack Compose performance gotchas with your AI coding agent (Android Developers Blog)](https://developer.android.com/blog/posts/jetpack-compose-performance-skill-ai-agent)
- [What's new in Android CLI and skills — profiling & 40+ skills (Android Developers Blog)](https://developer.android.com/blog/posts/android-cli-skills-compose-previews-crashlytics-profiling)
- [Compose 성능 - Backwards Writes 피하기 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/backwards-write)
- [Strong Skipping Mode 안내 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)
- [커스텀 Modifier와 `Modifier.Node` 구현 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers)
- [`Modifier.composed`에서 `Modifier.Node`로 이전하기 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers-node)

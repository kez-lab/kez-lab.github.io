---
layout: post
title: "[Android/Compose] 리컴포지션이 새는 화면을 Android CLI와 Perfetto로 고치고 실측하기"
display_title: "리컴포지션이 새는 Compose 화면을 Android CLI와 Perfetto로 고치고 실측하기"
heading_title: "리컴포지션이 새는 화면을 Android CLI와 Perfetto로 고치고 실측하기"
topic_label: "Android · Compose"
description: "Study Timer의 공부 계획 탭을 Android CLI jetpack-compose-performance로 최적화하고 Perfetto로 메인 스레드 비용 차이를 실측합니다."
date: 2026-12-29T20:50:00+09:00
categories:
  - Android
related_posts:
  - /posts/android-inapp-mcp-server-agent-testing/
  - /posts/android-apksim-multi-instance-benchmark/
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

이럴 때 보통 Layout Inspector의 리컴포지션 숫자를 보면서 감으로 `@Immutable`을 붙이거나 `remember`를 덧대곤 했습니다. 숫자는 줄어든 것 같은데 실제로 메인 스레드 시간이 얼마나 줄었는지, 레이아웃과 그리기 단계 비용이 얼마나 아껴졌는지는 확인하지 못하고 넘어갈 때가 많았습니다.

마침 최근 업데이트된 Android CLI(`1.1.17205650`)에 [Google 공식 **`jetpack-compose-performance`** 스킬](https://developer.android.com/blog/posts/jetpack-compose-performance-skill-ai-agent)과 Perfetto 기반의 [**`android profiler systemtrace`** 프로파일링 기능](https://developer.android.com/blog/posts/android-cli-skills-compose-previews-crashlytics-profiling)이 함께 들어왔습니다.

실제로 얼마나 효과가 있는지 눈과 숫자로 확인해보고 싶어서, 기존 [**`kez-lab/study-timer`**](https://github.com/kez-lab/study-timer) 앱에 타이머 상태 머신과 실시간으로 연동되는 **'계획'(`PlanScreen`)** 탭을 새로 추가했습니다. 먼저 실무에서 자주 나오는 비효율적인 리컴포지션 패턴으로 기능을 구현한 뒤([`before-unoptimized`](https://github.com/kez-lab/study-timer/tree/before-unoptimized)), Android CLI 스킬 기준대로 리팩터링하고([`after-optimized`](https://github.com/kez-lab/study-timer/tree/after-optimized), [변경 코드 비교](https://github.com/kez-lab/study-timer/compare/before-unoptimized...after-optimized)) Perfetto 시스템 트레이스로 전후 차이를 재봤습니다.

결과가 어떻게 달라졌는지 비교 영상부터 먼저 보시죠.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline style="width:100%;max-width:620px;aspect-ratio:1120/1336;height:auto;" poster="{{ '/assets/img/compose-perf-study-timer/before-vs-after-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}">Before/After 비교 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">Study Timer의 '계획' 탭에서 같은 20초 시나리오를 실행한 Before(좌)와 After(우). 각 구역 오른쪽 위의 숫자가 누적 리컴포지션 횟수입니다.</figcaption>
</figure>

두 화면은 기능도 같고 돌아가는 애니메이션도 똑같습니다.

그런데 시나리오가 끝난 시점을 보면 왼쪽(Before)은 타이머가 흐르고 스크롤을 내렸을 뿐인데 루트 화면(`PlanScreen #872`), 타이머 헤더(`PlanTimerHero #109`), 원형 진행 링(`Ring #255`)까지 화면 전체가 붉게 치솟습니다.

반면 오른쪽(After)은 같은 시점에 루트 화면 `#15`, 타이머 헤더 `#1`, 원형 진행 링 `#2`에 머뭅니다. 실시간으로 숫자가 바뀌는 시계 텍스트(`Digits #185`)와 사용자가 직접 누른 입력 영역(`GoalInput #5`)만 딱 필요한 만큼 다시 그려진 것이죠.

(영상에 보이는 리컴포지션 배지는 눈으로 범위를 확인하기 위해 `--ez recomp_badges true` 인텐트 플래그로 녹화할 때만 켠 오버레이입니다. 일반 실행과 뒤에서 다룰 Perfetto 측정에서는 이 오버레이가 완전히 꺼진 순수 `release` 빌드로 동작합니다.)

---

## 1. Study Timer에 추가한 '계획' 탭은 어떻게 생겼을까?

코드를 보기 전에 이 화면이 어떤 구역들로 이루어져 있는지부터 짚어보겠습니다. 기존 `Study Timer`의 하단 네비게이션에 추가한 **'계획'(`Page.Plan`)** 탭 안에 리컴포지션 실수가 자주 나오는 네 가지 UI 구역을 위에서 아래로 배치했습니다.

1. **타이머 연동 헤더 (`PlanTimerHero`)**: 실제 `TimerViewModel`과 연동되어 50ms마다 갱신되는 남은 시간, 원형 진행 링, 깜박이는 상태 점, 시간 프리셋 칩 4개와 `? 집중 팁` 팝업
2. **조작 버튼과 설정 다이얼로그 (`PlanControlBar`)**: 집중 시작·일시정지·초기화 버튼과 분 단위 목표를 직접 입력하는 `PlanGoalDialog`
3. **목표 입력창과 에러 배너 (`PlanGoalInputSection`)**: 과목 검색 겸 새 목표 추가 입력창, 글자 수·특수문자 조건 위반 시 좌우로 흔들리는 경고 배너(`PlanErrorBanner`), 카테고리 필터 칩
4. **확장형 과목 체크리스트 (`LazyColumn`)**: 오늘 실제 집중 시간과 연동되는 요약 배너(`PlanSummaryCard`), 탭하면 메모·체크리스트·집중 시작 버튼이 펼쳐지는 계획 카드 48개(`ExpandablePlanCard`), 맨 위로 가기 FAB(`ScrollToTopFab`)

최적화 전과 후에 이 네 구역으로 상태가 흘러가는 구조가 어떻게 바뀌었는지 그림으로 보면 훨씬 단순합니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="arch-svg" viewBox="0 0 860 390" role="img" aria-label="루트 컴포저블 PlanScreen이 50ms 타이머와 스크롤 오프셋을 읽어 하위 구역 전체를 재실행하던 Before 구조와, 말단 구독 및 Layout·Draw 단계로 격리한 After 구조를 비교한 도식" style="width:100%;min-width:660px;height:auto;display:block;">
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
  <text x="52" y="88" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">PlanScreen (루트)</text>
  <text x="388" y="88" text-anchor="end" fill="var(--svg-red)" font-size="13" font-weight="700">1,381회</text>
  <text x="52" y="111" fill="var(--text-muted-color, #656d76)" font-size="12">50ms 타이머 + 스크롤 오프셋 + Backwards Write 중첩</text>

  <text x="220" y="147" text-anchor="middle" fill="var(--svg-red)" font-size="12" font-weight="700">▼ 매 틱·매 스크롤마다 하위 구역 연쇄 재실행</text>

  <rect x="38" y="160" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="185" fill="var(--text-color, #2f353d)" font-size="12.5">① 헤더(451회) · 링(448회) · 상태 점(1,382회)</text>
  <text x="388" y="185" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">매번 재할당</text>

  <rect x="38" y="208" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="233" fill="var(--text-color, #2f353d)" font-size="12.5">② 조작 버튼 바 · 좌표 추적 팁 팝업</text>
  <text x="388" y="233" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">25회 · 21회</text>

  <rect x="38" y="256" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="281" fill="var(--text-color, #2f353d)" font-size="12.5">③ 요약 배너 · 흔들림 에러 배너</text>
  <text x="388" y="281" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">257회 · 58회</text>

  <rect x="38" y="304" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="52" y="329" fill="var(--text-color, #2f353d)" font-size="12.5">④ LazyColumn 카드 48개 (key 없음 · composed)</text>
  <text x="388" y="329" text-anchor="end" fill="var(--svg-red)" font-size="12.5" font-weight="700">165회 · 164회</text>

  <!-- Right: After -->
  <rect x="440" y="20" width="400" height="350" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="458" y="48" fill="var(--svg-green)" font-size="15" font-weight="700">After: 말단 구독과 Layout · Draw 단계로 격리</text>
  <rect x="458" y="64" width="364" height="62" rx="9" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="472" y="88" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">PlanScreen (루트)</text>
  <text x="808" y="88" text-anchor="end" fill="var(--svg-green)" font-size="13" font-weight="700">10회</text>
  <text x="472" y="111" fill="var(--text-muted-color, #656d76)" font-size="12">저빈도 상태만 유지 · 50ms 타이머·노출 카운터 분리</text>

  <text x="640" y="147" text-anchor="middle" fill="var(--svg-green)" font-size="12" font-weight="700">▼ 값이 바뀐 말단 컴포넌트와 그리기 단계만 갱신</text>

  <rect x="458" y="160" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="185" fill="var(--text-color, #2f353d)" font-size="12.5">① 헤더(4회) · 링(1회) · 상태 점(0회, Draw 격리)</text>
  <text x="808" y="185" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">-99% 이상</text>

  <rect x="458" y="208" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="233" fill="var(--text-color, #2f353d)" font-size="12.5">② 조작 버튼 바 · 앵커 Popup → 탭할 때만 실행</text>
  <text x="808" y="233" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">0회 · 1회</text>

  <rect x="458" y="256" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="281" fill="var(--text-color, #2f353d)" font-size="12.5">③ 요약 배너 · 에러 배너 → Layout offset 이관</text>
  <text x="808" y="281" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">0회 · 2회</text>

  <rect x="458" y="304" width="364" height="40" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="472" y="329" fill="var(--text-color, #2f353d)" font-size="12.5">④ LazyColumn → key + 카드별 구독 + Modifier.Node</text>
  <text x="808" y="329" text-anchor="end" fill="var(--svg-green)" font-size="12.5" font-weight="700">93회 · 0회</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">Before는 루트 PlanScreen이 1,381번 실행되며 하위 구역을 매번 끌고 들어가지만, After는 루트 호출을 10회로 줄이고 그리기·배치 단계로 상태를 격리했습니다.</figcaption>
</figure>

코드 점검과 트레이스 수집에는 Android CLI가 제공하는 공식 스킬 두 개를 설치해 썼습니다.

```bash
android skills add jetpack-compose-performance
android skills add android-profiler
```

---

## 2. `jetpack-compose-performance`로 코드 고치기

`jetpack-compose-performance` 스킬은 상태·스냅샷, 레이아웃, Lazy 리스트, 애니메이션, 이펙트, 그래픽, `Modifier.Node`까지 일곱 가지 기준으로 코드를 점검합니다.

[`kez-lab/study-timer`](https://github.com/kez-lab/study-timer/compare/before-unoptimized...after-optimized)에 적용한 핵심 수정은 크게 네 가지로 요약됩니다.

### 2-1. 50ms 타이머와 애니메이션은 루트에서 내리고 그리기 단계로 미룬다

Before에서 화면 전체를 가장 심하게 흔들었던 범인은 루트 컴포저블인 `PlanScreen`이었습니다.

`PlanViewModel`이 실제 타이머의 남은 시간(`remainingMs`)을 50ms마다 갱신하면서 `PlanUiState` 하나에 넣어 통째로 `copy()`로 내보냈고, `PlanScreen`이 그 상태와 픽셀 단위 스크롤 오프셋을 맨 위에서 읽고 있었습니다.

```kotlin
// Before: 루트 PlanScreen에서 50ms 타이머와 스크롤 오프셋을 읽고 매번 48개 리스트를 필터링
val uiState by planViewModel.uiState.collectAsStateWithLifecycle()
val scrollOffsetPx = listState.firstVisibleItemScrollOffset
val progress = (uiState.remainingMs.toFloat() / uiState.totalDurationMs).coerceIn(0f, 1f)

val filteredPlans = uiState.plans.filter { item -> ... }
```

타이머가 돌기 시작하면 1초에 스무 번씩 `PlanScreen`이 다시 실행되면서 48개 계획 리스트 필터링과 요약 합산이 매번 반복됩니다. 깜박이는 상태 점(`PulseStatusDot`) 역시 `Modifier.scale(scale).alpha(alpha)`를 컴포지션 본문에서 읽고 있어 초당 60번씩 자기 스코프를 깨우고 있었습니다.

이를 해결하려고 먼저 `PlanViewModel`에서 자주 바뀌는 스트림을 루트 상태에서 완전히 분리했습니다. 50ms마다 바뀌는 `remainingMs: StateFlow<Long>`과 스크롤할 때마다 올라가는 `impressionCount: StateFlow<Int>`를 별도 프로퍼티로 떼어내, 실제로 그 값을 그리는 말단 컴포넌트만 구독하게 바꿨습니다.

그다음 원형 진행 링(`PlanProgressRing`)은 별도 `Canvas` 노드를 없애고, Compose의 한 프레임 3단계(**Composition → Layout → Draw**) 중 마지막 **Draw 단계**에서만 타이머 상태를 읽도록 미뤘습니다.

```kotlin
// After: Path와 Stroke는 drawWithCache에 캐시하고, 50ms 타이머 값은 onDrawBehind에서만 읽음
Spacer(
    modifier = Modifier
        .fillMaxSize()
        .drawWithCache {
            val strokePx = 8.dp.toPx()
            val inset = strokePx / 2f
            val arcRect = Rect(Offset(inset, inset), Size(size.width - strokePx, size.height - strokePx))
            val strokeStyle = Stroke(width = strokePx, cap = StrokeCap.Round)
            val cachedArcPath = Path()
            onDrawBehind {
                val progress = (remainingState.value / safeTotal).coerceIn(0f, 1f)
                drawArc(color = trackColor, startAngle = 0f, sweepAngle = 360f, useCenter = false,
                    topLeft = arcRect.topLeft, size = arcRect.size, style = strokeStyle)
                cachedArcPath.rewind()
                cachedArcPath.arcTo(arcRect, -90f, 360f * progress, forceMoveTo = false)
                drawPath(path = cachedArcPath, color = activeColor, style = strokeStyle)
            }
        },
)
```

`remainingState.value`를 `onDrawBehind` 안에서만 읽고 `cachedArcPath.rewind()`로 내부 버퍼를 재사용하면, 50ms마다 시간이 흘러도 Composition과 Layout은 한 번도 돌지 않고 화면만 다시 그립니다.

같은 원리로 깜박이는 상태 점은 `Modifier.graphicsLayer { ... }`로 넘겼고, 시계 텍스트(`PlanTimerDigits`)도 `computedStateOf { remainingState.value / 100L }`을 거쳐 실제로 `0.1초` 자릿수가 바뀔 때만 텍스트를 갱신하도록 줄였습니다.

### 2-2. 컴포지션 중 상태 덮어쓰기를 없애고 `computedStateOf`를 쓴다

상단 제목 옆 노출 안내와 에러 배너에는 실무에서 무심코 넣기 쉬운 [Backwards Write](https://developer.android.com/develop/ui/compose/performance/backwards-write)와 컴포지션 단계 애니메이션 읽기가 섞여 있었습니다.

한 프레임의 컴포지션 위쪽에서 이미 읽은 상태 값을 아래쪽에서 곧바로 덮어쓰는 패턴입니다.

```kotlin
// Before: 위쪽 PageTitle에서 먼저 읽은 visibleCardCount를 같은 컴포지션 본문 아래쪽에서 덮어씀
var visibleCardCount by remember { mutableIntStateOf(0) }

LazyColumn(state = listState) {
    item {
        PageTitle("공부 계획", onProfile) {
            Text("노출 ${uiState.impressionCount}회 · 화면 ${visibleCardCount}개")
        }
    }
    // ...
}
visibleCardCount = listState.layoutInfo.visibleItemsInfo.size
```

이미 읽힌 `visibleCardCount`를 컴포지션 끝에서 바꾸면 Compose는 방금 계산한 프레임이 낡았다고 판단해 다음 리컴포지션을 즉시 다시 예약합니다. 에러 배너(`PlanErrorBanner`)도 좌우 흔들림을 `Modifier.offset(x = animatedShakeDp)`로 컴포지션에서 읽고 있어 흔들리는 내내 배너 전체가 재실행됐습니다.

수정할 때는 `visibleCardCount` 역방향 쓰기를 걷어내고 `remember`로 캐시된 `filteredPlans.size`를 바로 표시했습니다. 에러 배너의 흔들림 이동은 람다 버전인 `Modifier.offset { IntOffset(shakePx.value.roundToInt(), 0) }`으로 Layout 단계에 미뤄 흔들리는 동안 리컴포지션이 `0회`가 되도록 바꿨습니다.

그리고 스크롤 위치에 따라 맨 위로 가기 FAB를 띄우는 로직은 기존 `produceState` + `snapshotFlow` 코루틴 대신 Compose 1.13에 새로 들어온 **`computedStateOf`**로 교체했습니다.

```kotlin
// After (Compose 1.13+): 첫 번째 보이는 아이템 인덱스가 1을 넘나들 때만 FAB 노출 갱신
@Composable
private fun ScrollToTopFab(listState: LazyListState, onScrollToTop: () -> Unit) {
    val isVisible by remember(listState) {
        computedStateOf { listState.firstVisibleItemIndex > 1 }
    }
    if (isVisible) {
        ExtendedFloatingActionButton(onClick = onScrollToTop) { Text("맨 위로") }
    }
}
```

기존에 익숙한 `derivedStateOf`와는 결과를 캐시하는 방식에서 차이가 납니다.

| 구분 | `computedStateOf` (Compose 1.13+) | `derivedStateOf` |
| --- | --- | --- |
| 계산 시점 | 값을 캐시하지 않고 **읽힐 때마다** 식을 다시 계산 | 결과를 캐시해 두고 의존 상태가 바뀔 때만 재계산 |
| 무효화 비용 | 캐시 초기화·갱신 과정이 없어 **매우 가벼움** | 입력이 자주 바뀔수록 캐시 무효화·스냅샷 갱신 비용 발생 |
| 잘 맞는 곳 | `firstVisibleItemIndex > 1`처럼 가볍고 패스당 1~2번만 읽는 조건식 | 리스트 필터링·정렬처럼 계산이 무겁거나 한 패스에서 여러 번 읽는 값 |

단순한 숫자 비교 하나 때문에 캐시 장부와 스냅샷 리스너를 관리할 필요가 없으니, 스크롤 임계치나 `0.1초` 단위 시간 자르기 같은 가벼운 파생 조건에는 `computedStateOf`가 잘 맞습니다.

### 2-3. 팝업과 `LazyColumn` 카드는 변경된 항목만 반응하게 격리한다

`? 집중 팁` 버튼 아래 뜨는 플로팅 팝업(`PlanTipPopup`)은 원래 `Modifier.onGloballyPositioned`로 부모 영역 좌표를 `MutableState`에 계속 기록하고 있었습니다. 스크롤할 때마다 콜백이 불리고 불필요한 상태 쓰기가 일어나는 구조였죠.

이 코드는 버튼과 같은 `Box` 안에 `Popup(alignment = Alignment.TopEnd, offset = ...)`을 직접 배치해 좌표 추적 리스너 자체를 없앴습니다.

그다음 48개 과목 체크리스트(`LazyColumn`)는 세 단계로 정리했습니다.

**첫째, `key`·`contentType` 지정과 펼침 상태 구독 좁히기입니다.**

Before에서는 `items(filteredPlans)`에 `key`가 없었고, 아이템 안에서 `filteredPlans.indexOf(item)`으로 순번을 찾으며(`O(N²)`), 펼침 여부를 `mutableStateListOf<Long>()`에 담아 바깥 블록에서 `expandedIds.contains(item.id)`로 읽었습니다. 카드 하나만 펼쳐도 리스트 스코프 전체가 무효화되는 구조입니다.

After에서는 `itemsIndexed`에 기본형 `Long` `key`와 `contentType`을 지정하고, `mutableStateSetOf<Long>()`과 카드별 `computedStateOf`로 **자기 ID의 펼침 여부가 바뀔 때만** 하위 본문이 열리도록 가뒀습니다.

```kotlin
// After: SnapshotStateSet(O(1)) + 카드별 computedStateOf로 형제 카드의 리컴포지션 차단
val expandedIds = remember { mutableStateSetOf<Long>() }

itemsIndexed(
    items = filteredPlans,
    key = { _, item -> item.id },
    contentType = { _, item -> item.type },
) { index, item ->
    val isExpandedState = remember(item.id, expandedIds) {
        computedStateOf { item.id in expandedIds }
    }
    ExpandablePlanCard(
        index = index,
        item = item,
        isExpandedProvider = { isExpandedState.value },
        // ...
    )
}
```

**둘째, 카드마다 붙어 있던 [`Modifier.composed`](https://developer.android.com/develop/ui/compose/custom-modifiers-node)를 [`Modifier.Node`](https://developer.android.com/develop/ui/compose/custom-modifiers#implement-custom)로 교체했습니다.**

`Modifier.composed`는 반환값이 스킵되지 않아 스크롤 중 새 카드가 바인딩될 때마다 매번 서브컴포지션을 일으킵니다. 카드 왼쪽의 카테고리 강조선을 그리던 `planCardAccent`를 `DrawModifierNode`로 옮기니 서브컴포지션 호출이 `164회 → 0회`로 사라졌습니다.

```kotlin
// After: ModifierNodeElement + DrawModifierNode로 서브컴포지션 없이 강조선 그리기
private class PlanCardAccentNode(
    var accentColor: Color,
    var completed: Boolean,
) : DrawModifierNode, Modifier.Node() {
    override fun ContentDrawScope.draw() {
        drawContent()
        val barWidth = 5.dp.toPx()
        val insetY = 8.dp.toPx()
        drawRoundRect(
            color = accentColor.copy(alpha = if (completed) 0.35f else 1f),
            topLeft = Offset(0f, insetY),
            size = Size(barWidth, (size.height - insetY * 2f).coerceAtLeast(0f)),
            cornerRadius = CornerRadius(barWidth, barWidth),
        )
    }
}
```

**셋째, 아이템 내부의 `CompositionLocal` 조회와 노출 이펙트를 정리했습니다.**

카드마다 반복해서 읽던 `LocalDensity.current`와 `DateTimeFormatter` 생성은 화면 루트(`PlanScreen`)에서 한 번만 만들어 파라미터로 내려줬습니다. 프리페치 단계에서 화면에 보이지도 않은 카드까지 코루틴을 띄우던 `LaunchedEffect(Unit)` 노출 집계도 코루틴 할당이 없는 `Modifier.onVisibilityChanged(minFractionVisible = 0.6f, minDurationMs = 400L)`로 바꿨습니다.

### 2-4. 왜 `ImmutableList`와 `@Immutable`은 하나도 추가하지 않았을까?

리팩터링 전에는 계획 카드 안의 `checklist: List<String>`이나 화면 상태의 `plans: List<StudyPlanItem>`을 `ImmutableList`로 바꾸고 `@Immutable`을 붙여야 할 거라 생각했습니다. 예전 Compose 최적화에서는 거의 기본 공식처럼 쓰던 방법이기 때문입니다.

그런데 최신 `jetpack-compose-performance` 스킬의 기준은 반대였습니다.

[Strong Skipping Mode](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)가 기본으로 켜진 지금의 Compose 컴파일러는 일반 `kotlin.collections.List` 같은 불안정 파라미터도 **인스턴스 참조 비교(`===`, `O(1)`)**만으로 곧바로 스킵합니다.

오히려 리스트를 품은 모델에 `@Immutable`을 붙이거나 `ImmutableList`로 바꾸면 컴파일러가 참조 비교 대신 구조적 동등성 검사(`.equals()`)를 호출합니다. 비교할 때마다 리스트 원소를 하나씩 순회하는 `O(N)` 비용이 새로 생기는 셈입니다.

그래서 이번 `Study Timer`의 After 코드에도 `@Immutable`, `@Stable`, `ImmutableList`는 한 줄도 추가하지 않았습니다.

---

## 3. Android CLI와 Perfetto로 직접 실측하기

코드를 다 고쳤으니 실제로 얼마나 빨라졌는지 숫자로 확인할 차례입니다.

측정 환경은 `Pixel_9` 에뮬레이터(API 36, ARM64)에 `isDebuggable = false`와 `<profileable android:shell="true" />`을 켠 `io.github.kezlab.studytimer`의 `release` 빌드로 맞췄습니다. 집중 타이머 시작, 에러 입력과 흔들림, 검색 필터, 50분 프리셋 전환, 팁 팝업·목표 설정 다이얼로그 열기, 카드 확장·축소, 빠른 4회 플링 스크롤과 맨 위로 복귀까지 약 20초 동안 똑같은 자동화 스크립트를 실행했습니다.

### 3-1. 측정할 때 주의해야 할 두 가지 함정

기존 `Study Timer` 저장소에서 `android profiler systemtrace`를 돌릴 때 두 가지를 먼저 맞춰야 정확한 숫자가 나왔습니다.

1. **`runtime-tracing 1.13+`와 `compileSdk 37.1` 조건**: 기존 프로젝트의 Compose BOM(`2026.09.00`)에는 컴포저블 이름별 추적에 필요한 최신 런타임 트레이싱이 없어 BOM을 `2026.12.00`(`androidx.compose.runtime:runtime-tracing:1.13.1`)으로 올렸습니다. AGP `9.3.1`에서는 Compose `1.13.1` AAR 메타데이터가 `compileSdk 37.1` 이상을 요구하므로 `android sdk install platforms/android-37.1`로 SDK를 맞추고 빌드했습니다.
2. **계측 오버헤드 분리 (2회 측정)**: `--enable=compose`를 통째로 켜면 세부 리컴포지션 원인 추적(`compose.recomposition`)까지 함께 켜져 트레이스 크기가 수십~백 MB 단위로 불어나고 프레임 시간이 왜곡됩니다.

그래서 아래처럼 **프레임·CPU 측정용 순수 트레이스**와 **컴포저블 호출 횟수 집계용 트레이스**를 따로 기록했습니다.

```bash
# 1) 프레임·CPU·페이즈 시간 측정 (계측 부하 없이 그래픽 프리셋만 사용)
android profiler systemtrace start --device=emulator-5554 \
  --preset=graphics --package=io.github.kezlab.studytimer \
  --duration=22 --wait -o pure.perfetto-trace

# 2) 컴포저블 함수별 실행 횟수 집계 (compose.composition만 선택 활성화)
android profiler systemtrace start --device=emulator-5554 \
  --preset=graphics --enable=compose.composition \
  --package=io.github.kezlab.studytimer \
  --duration=22 --wait -o compose.perfetto-trace
```

### 3-2. 컴포저블 호출 횟수는 얼마나 줄었나?

두 번째 트레이스(`--enable=compose.composition`)를 `Perfetto trace_processor`로 조회한 컴포저블별 실행 횟수입니다. 앞에서 도식으로 봤던 네 구역의 불필요한 재실행이 그대로 사라졌습니다.

| 컴포저블 (`io.github.kezlab.studytimer`) | Before 실행 횟수 (누적 시간) | After 실행 횟수 (누적 시간) | 감소율 |
| --- | ---: | ---: | ---: |
| `PlanScreen` (계획 탭 루트) | `1,381회` (`390.88 ms`) | `10회` (`5.70 ms`) | **-99.3%** |
| `PulseStatusDot` (60fps 상태 점) | `1,382회` (`52.52 ms`) | `0회` (`graphicsLayer` Draw 격리) | **-100%** |
| `PlanTimerHero` (타이머 헤더 카드) | `451회` (`181.97 ms`) | `4회` (`6.06 ms`) | **-99.1%** |
| `PlanProgressRing` (원형 진행 링) | `448회` (`7.16 ms`) | `1회` (`0.17 ms`, 이후 Draw만 실행) | **-99.8%** |
| `PlanTimerDigits` (시간 숫자 텍스트) | `448회` (`38.09 ms`) | `230회` (`54.16 ms`, `0.1초` 단위만 갱신) | **-48.7%** |
| `PlanSummaryCard` / `PlanControlBar` | `257회` / `25회` | `0회` / `0회` (주행·스크롤 중 완전 스킵) | **-100%** |
| `PlanErrorBanner` (흔들림 에러 배너) | `58회` (`11.21 ms`) | `2회` (`0.35 ms`, Layout `offset` 격리) | **-96.6%** |
| `PlanTipPopup` / `PlanGoalDialog` | `21회` / `1회` | `1회` / `1회` | **-95.2%** |
| `ExpandablePlanCard` (리스트 카드 48개) | `165회` (최대 `7.36 ms`) | `93회` (최대 `3.13 ms`, 화면 진입 시만) | **-43.6% (최대 -57.5%)** |
| `planCardAccent` (`Modifier.composed`) | `164회` (`2.56 ms`) | `0회` (`Modifier.Node` 전환) | **-100%** |

### 3-3. 메인 스레드 CPU와 렌더링 단계 시간은 얼마나 줄었나?

그렇다면 컴포저블 호출이 줄어든 만큼 실제 메인 스레드 비용도 아껴졌을까요? 계측 오버헤드를 완전히 뺀 첫 번째 순수 트레이스(`--preset=graphics`, `data_loss = 0`, `lmk_kills = 0`) 결과입니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="perf-svg" viewBox="0 0 860 360" role="img" aria-label="Study Timer 계획 탭의 Before와 After Perfetto 순수 시스템 트레이스 주요 지표 감소 폭을 비교한 가로 막대 차트" style="width:100%;min-width:660px;height:auto;display:block;">
  <style>
    .perf-svg { --svg-red: #b91c1c; --svg-green: #047857; --svg-amber: #b45309; --bar-bg: #e5e7eb; }
    @media (prefers-color-scheme: dark) {
      html:not([data-mode="light"]) .perf-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --bar-bg: #334155; }
    }
    html[data-mode="dark"] .perf-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; --bar-bg: #334155; }
  </style>
  <rect x="4" y="4" width="852" height="352" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <text x="28" y="38" fill="var(--heading-color, #1f2328)" font-size="16" font-weight="700">Perfetto 순수 시스템 트레이스 비교 (Study Timer 계획 탭 · Release · 22s)</text>
  <rect x="612" y="24" width="12" height="12" rx="3" fill="var(--svg-red)"/>
  <text x="630" y="35" fill="var(--text-color, #334155)" font-size="12.5">Before</text>
  <rect x="698" y="24" width="12" height="12" rx="3" fill="var(--svg-green)"/>
  <text x="716" y="35" fill="var(--text-color, #334155)" font-size="12.5">After (최적화 후)</text>

  <!-- Row 1: Recomposer:recompose -->
  <text x="28" y="78" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">Recomposer:recompose</text>
  <rect x="235" y="64" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="64" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="76" fill="var(--svg-red)" font-size="12" font-weight="700">1,208.9 ms</text>
  <rect x="235" y="83" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="83" width="112" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="357" y="95" fill="var(--svg-green)" font-size="12" font-weight="700">294.3 ms (-75.7%)</text>

  <!-- Row 2: Compose:recompose count -->
  <text x="28" y="138" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">Compose:recompose 횟수</text>
  <rect x="235" y="124" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="124" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="136" fill="var(--svg-red)" font-size="12" font-weight="700">8,063회</text>
  <rect x="235" y="143" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="143" width="57" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="302" y="155" fill="var(--svg-green)" font-size="12" font-weight="700">994회 (-87.7%)</text>

  <!-- Row 3: AndroidOwner:measureAndLayout -->
  <text x="28" y="198" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">measureAndLayout 시간</text>
  <rect x="235" y="184" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="184" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="196" fill="var(--svg-red)" font-size="12" font-weight="700">969.7 ms (1,457회)</text>
  <rect x="235" y="203" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="203" width="195" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="440" y="215" fill="var(--svg-green)" font-size="12" font-weight="700">411.1 ms (-57.6% · 600회)</text>

  <!-- Row 4: Record View#draw() -->
  <text x="28" y="258" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">Record View#draw() 시간</text>
  <rect x="235" y="244" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="244" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="256" fill="var(--svg-red)" font-size="12" font-weight="700">1,046.2 ms</text>
  <rect x="235" y="263" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="263" width="189" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="434" y="275" fill="var(--svg-green)" font-size="12" font-weight="700">429.5 ms (-58.9%)</text>

  <!-- Row 5: Main thread CPU -->
  <text x="28" y="318" fill="var(--heading-color, #1f2328)" font-size="13" font-weight="600">메인 스레드 CPU 시간</text>
  <rect x="235" y="304" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="304" width="460" height="14" rx="4" fill="var(--svg-red)"/>
  <text x="706" y="316" fill="var(--svg-red)" font-size="12" font-weight="700">3,419.9 ms</text>
  <rect x="235" y="323" width="460" height="14" rx="4" fill="var(--bar-bg)"/>
  <rect x="235" y="323" width="264" height="14" rx="4" fill="var(--svg-green)"/>
  <text x="509" y="335" fill="var(--svg-green)" font-size="12" font-weight="700">1,962.7 ms (-42.6%)</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">리컴포지션 호출이 87.7% 줄면서 측정·배치(measureAndLayout)와 그리기 기록(Record View#draw)까지 함께 절반 이하로 줄었고, 22초 동안 메인 스레드 CPU 점유 시간이 1.46초 절감됐습니다.</figcaption>
</figure>

세부 단계별 수치를 나란히 놓고 보면 Compose의 3단계 파이프라인 전체에서 비용이 빠진 흐름이 선명하게 보입니다.

| Perfetto 지표 (`--preset=graphics`) | Before | After | 변화 |
| --- | ---: | ---: | ---: |
| `Recomposer:recompose` 누적 / 최대 | `1,208.94 ms` (최대 `16.81 ms`) | `294.34 ms` (최대 `9.91 ms`) | **-75.7% (4.11배 단축)** |
| `Compose:recompose` 호출 / 누적 | `8,063회` (`873.95 ms`) | `994회` (`263.31 ms`) | **-87.7% 호출 감소** |
| `AndroidOwner:measureAndLayout` 호출 / 누적 | `1,457회` (`969.68 ms`) | `600회` (`411.07 ms`) | **-58.8% 호출 / -57.6% 시간** |
| `Record View#draw()` 누적 / `AndroidOwner:draw` | `1,046.20 ms` / `1,333회` | `429.47 ms` / `689회` | **-58.9% 시간 / -48.3% 호출** |
| 메인 스레드 CPU / `Jit thread pool` CPU | `3,419.87 ms` / `560.69 ms` | `1,962.66 ms` / `390.62 ms` | **메인 -42.6% / JIT -30.3%** |

특히 눈에 띄는 지점은 리컴포지션만 줄어든 게 아니라 **`measureAndLayout`(-57.6%)과 `Record View#draw()`(-58.9%)까지 함께 절반 이하로 떨어졌다**는 점입니다.

루트와 카드 전체가 매 틱마다 무효화되지 않으니, 레이아웃 측정 패스와 RenderNode 디스플레이 리스트 재기록까지 연쇄적으로 생략된 결과입니다. `Modifier.composed` 서브컴포지션과 `snapshotFlow` 코루틴 경로가 사라지면서 런타임 `Jit thread pool`이 컴파일해야 할 코드량도 `30.3%` 함께 줄었습니다.

반면 실제로 화면에 똑같은 60fps 상태 점과 20Hz 진행 링, 스크롤 애니메이션을 색칠하는 `RenderThread` CPU 시간(`6.23s → 7.33s`)은 그대로 유지됩니다. 사용자 눈에 보이는 움직임은 하나도 줄이지 않고 **메인 스레드가 그림을 준비하며 태우던 헛수고만 `1.46초` 걷어낸 셈**입니다.

### 3-4. 60Hz 화면에서 안 끊겨 보인다고 그냥 넘어가도 될까?

프레임 타임라인(`android_frames` + `actual_frame_timeline_slice`)을 Perfetto SQL로 조회해보면 흥미로운 사실이 하나 더 나옵니다.

```sql
INCLUDE PERFETTO MODULE android.frames.timeline;
SELECT ROUND((f.ts - (SELECT MIN(ts) FROM android_frames WHERE process_name = 'io.github.kezlab.studytimer'))/1e9, 2) AS rel_s,
       ROUND(f.dur/1e6, 2) AS frame_ms, a.jank_type
FROM android_frames AS f
JOIN actual_frame_timeline_slice AS a ON f.actual_frame_timeline_id = a.id
WHERE f.process_name = 'io.github.kezlab.studytimer'
  AND a.jank_type GLOB '*App Deadline Missed*'
ORDER BY rel_s ASC;
```

60Hz 주사율로 동작하는 빠른 ARM64 에뮬레이터에서는 Before에서도 평균 프레임 시간이 `14.45 ms`로 60Hz 마감선(`16.67 ms`) 바로 아래에 걸쳤습니다. 덕분에 공식 `App Deadline Missed`로 찍힌 프레임은 소프트 키보드(`adjustResize`)가 열리고 닫히던 `3.2~4.8초` 구간 1~2프레임(`23.5~40.3 ms`)뿐이었습니다.

실무에서 리컴포지션 누수를 오랫동안 눈치채지 못하는 이유가 바로 여기에 있습니다.

개발용 고성능 기기나 60Hz 에뮬레이터에서는 화면이 멀쩡히 굴러가는 것처럼 보이지만, Before의 `Recomposer:recompose` 단일 슬라이스 최대 시간은 **`16.81 ms`**까지 치솟아 있었습니다. **120Hz 단말의 한 프레임 예산(`8.33 ms`)을 이미 두 배 넘긴 수치**입니다. 여기에 네트워크 JSON 파싱이나 이미지 디코딩이 메인 스레드에 `2~3 ms`만 겹쳐도 그 즉시 프레임 드롭으로 터지게 됩니다.

눈대중으로 스크롤해 보고 넘어가는 대신 Perfetto로 `Recomposer:recompose` 시간과 메인 스레드 CPU 점유율을 직접 찍어봐야 하는 이유입니다.

---

## 4. 직접 고치고 재보면서 달라진 점검 순서

예전에는 Compose 화면을 최적화할 때 데이터 클래스에 `@Immutable`이 빠졌는지부터 찾곤 했습니다. 이번에 [`kez-lab/study-timer`](https://github.com/kez-lab/study-timer)의 계획 탭에 Android CLI `jetpack-compose-performance` 스킬과 Perfetto 트레이스를 한 흐름으로 적용해보니 손대야 할 순서가 훨씬 명확해졌습니다.

1. **루트에서 고빈도 스트림 떼어내기**: 타이머, 스크롤 오프셋, 노출 카운터, 무한 애니메이션이 화면 상단 컴포저블에 걸려 있는지 가장 먼저 봅니다.
2. **단계 미루기 (Composition → Layout → Draw)**: 위치 이동은 `Modifier.offset { ... }`으로, 투명도·회전·진행 링 그리기는 `graphicsLayer`와 `drawWithCache`(`Path.rewind()`)로 밀어 컴포지션 자체를 건너뜁니다.
3. **Lazy 리스트 구독 격리와 `Modifier.Node`**: `key`와 `contentType`을 챙기고, 아이템 펼침이나 선택 상태는 카드 안쪽 `computedStateOf`로 좁혀 형제 카드가 같이 도는 일을 막습니다.
4. **Perfetto는 2회 분리 측정**: 메인 스레드 CPU와 페이즈 시간은 `--preset=graphics` 순수 트레이스로, 함수별 실행 횟수는 `--enable=compose.composition`으로 나눠 찍어야 계측 왜곡에 속지 않습니다.

이번 실험의 전체 Before/After 코드는 [`kez-lab/study-timer` 저장소의 태그 비교 페이지](https://github.com/kez-lab/study-timer/compare/before-unoptimized...after-optimized)에서 그대로 확인할 수 있습니다. 다음에는 같은 화면에 Baseline Profile까지 적용해 초기 키보드 전환과 첫 스크롤 구간의 `Jit thread pool` 비용(`390 ms`)이 어디까지 줄어드는지도 비교해볼 생각입니다.

## 참고 자료

- [kez-lab/study-timer 저장소 및 Before vs After 코드 비교 (`before-unoptimized...after-optimized`)](https://github.com/kez-lab/study-timer/compare/before-unoptimized...after-optimized)
- [Catching Jetpack Compose performance gotchas with your AI coding agent (Android Developers Blog)](https://developer.android.com/blog/posts/jetpack-compose-performance-skill-ai-agent)
- [What's new in Android CLI and skills — profiling & 40+ skills (Android Developers Blog)](https://developer.android.com/blog/posts/android-cli-skills-compose-previews-crashlytics-profiling)
- [Compose 성능 - Backwards Writes 피하기 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/backwards-write)
- [Strong Skipping Mode 안내 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)
- [커스텀 Modifier와 `Modifier.Node` 구현 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers)
- [`Modifier.composed`에서 `Modifier.Node`로 이전하기 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers-node)

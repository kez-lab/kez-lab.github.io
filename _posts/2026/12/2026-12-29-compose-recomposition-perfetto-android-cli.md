---
layout: post
title: "[Android/Compose] 리컴포지션이 새는 화면을 Android CLI와 Perfetto로 고치고 실측하기"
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

Jetpack Compose로 화면을 빠르게 붙이다 보면 겉으로는 멀쩡하게 돌아가는데 안에서 리컴포지션이 쉬지 않고 도는 코드가 금방 생깁니다.

타이머처럼 자주 바뀌는 상태를 화면 맨 위에서 통째로 읽거나, 스크롤 오프셋을 컴포지션 본문에서 바로 꺼내 쓰는 경우가 대표적이죠. 여기에 펼쳐지는 카드 리스트까지 한 화면에 섞이면 카드 하나를 열었을 뿐인데 화면에 보이는 항목이 전부 다시 그려지기도 합니다.

보통 이럴 때는 Layout Inspector를 열어 숫자가 빠르게 올라가는 곳을 찾고, 데이터 클래스에 `@Immutable`을 붙이거나 `remember`를 몇 군데 감싸보는 식으로 손을 대곤 했습니다. 횟수는 줄어든 것 같은데 실제로 메인 스레드 시간이 얼마나 아껴졌는지, 프레임 드롭이 사라졌는지는 감으로만 남을 때가 많았습니다.

최근 업데이트된 Android CLI(`1.1.17205650`)를 확인해보니 Google 공식 `jetpack-compose-performance` 스킬과 Perfetto 기반의 `android profiler systemtrace`가 함께 들어와 있었습니다. 마침 두 도구를 한 흐름으로 묶어 써볼 좋은 기회라, 리컴포지션이 비효율적으로 일어나도록 의도한 **Study Timer** 샘플 앱을 먼저 만들고 스킬의 점검 기준대로 고친 뒤 Perfetto 트레이스로 전후 차이를 직접 재봤습니다.

## 같은 19초 시나리오에서 화면이 얼마나 다시 그려질까?

샘플로 만든 Study Timer는 실무 화면에서 흔히 한자리에 모이는 요소들을 한 화면에 넣어둔 앱입니다. 상단에는 50ms 단위로 틱이 올라가는 공부 타이머와 원형 진행 링, 깜박이는 상태 점이 있고, 바로 아래에는 시작·초기화·저장 버튼과 시간 프리셋 칩 4개가 붙어 있습니다. 그 밑으로는 입력값 길이나 특수문자에 따라 경고 배너가 흔들리며 뜨는 목표 입력창, 정보 버튼 아래 열리는 플로팅 팁 팝업과 목표 시간 설정 `Dialog`, 그리고 체크리스트와 메모를 펼칠 수 있는 학습 세션 카드 48개(`LazyColumn`)와 맨 위로 이동하는 FAB까지 함께 돌아갑니다.

전후 비교는 `Pixel_9` 에뮬레이터(API 36, ARM64, `1080x2424`)에서 `isDebuggable = false`와 `<profileable android:shell="true" />`을 켠 `release` 빌드로 맞췄습니다. Compose 버전은 BOM `2026.12.00`(Compose `1.13.1`, AGP `9.1.0`)입니다.

재현 시나리오는 약 19초짜리 셸 스크립트로 고정했습니다. 타이머를 시작한 뒤 한 글자만 입력해 에러 배너와 흔들림 애니메이션을 띄우고, 정상 입력으로 검색 필터를 걸었다가 프리셋 칩을 누릅니다. 이어서 플로팅 팁 팝업과 설정 다이얼로그를 차례로 열고 닫은 뒤 필터를 풀고, 세션 카드 두 개를 펼쳤다가 하나를 접고 나서 빠르게 네 번 플링 스크롤한 다음 맨 위로 버튼까지 누르는 순서입니다.

먼저 눈으로 보이는 차이부터 보시죠. 아래 영상은 리컴포지션 범위를 화면에서 바로 확인할 수 있도록 `State`를 읽지 않는 `SideEffect` + `drawWithContent` 배지(`show_recomp_overlay=true`)만 켠 채 같은 스크립트를 돌린 녹화본입니다. Perfetto 실측은 이 오버레이까지 완전히 끈 순수 릴리스 APK로 따로 돌렸습니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/compose-perf-study-timer/before-vs-after-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/compose-perf-study-timer/before-vs-after.mp4' | relative_url }}">Before/After 비교 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">동일한 19초 시나리오를 실행한 Before(좌)와 After(우). 왼쪽은 타이머 틱과 스크롤만으로 Header·Input+Err가 692회, Buttons가 195회까지 올라가지만 오른쪽은 Header #1, FAB #1, 카드 #1을 유지합니다.</figcaption>
</figure>

10.7초 부근을 보면 왼쪽(Before)은 가만히 타이머만 흐르고 스크롤만 했을 뿐인데 `Header #692`, `Buttons #195`, `Input+Err #692`, `FAB #12`까지 화면 전체의 배지가 붉게 올라갑니다. 오른쪽(After)은 같은 시점에 `Header #1`, `Buttons #3`, `Input+Err #6`, `FAB #1`입니다. 버튼 영역과 입력창은 스크립트가 실제로 탭하거나 글자를 넣었을 때만 다시 실행됐습니다.

## Perfetto로 찍어본 실제 비용 차이

배지 숫자가 줄어든 게 실제 메인 스레드 비용과 프레임 시간에 얼마나 영향을 줬는지는 `android-profiler` 스킬에 포함된 `Perfetto v59.1 trace_processor`로 확인했습니다. 두 트레이스 모두 버퍼 유실(`data_loss = 0`)이나 메모리 킬(`lmk_kills = 0`) 없이 기록됐습니다.

| 지표 (`--preset=graphics`, ~19초 동일 시나리오) | Before | After | 변화 |
| --- | ---: | ---: | ---: |
| `Recomposer:recompose` 누적 시간 | `1,336.74 ms` (950회) | `305.02 ms` (951회) | **-77.2% (4.38배 단축)** |
| `Compose:recompose` 호출 횟수 / 누적 시간 | `9,297회` (`998.28 ms`) | `862회` (`231.64 ms`) | **-90.7% 호출 감소 (10.8배↓)** |
| `AndroidOwner:measureAndLayout` 호출 / 누적 | `1,077회` (`678.39 ms`) | `534회` (`503.32 ms`) | **-50.4% 호출 감소 / 최대 -44.8%** |
| `Record View#draw()` 누적 / 최대 시간 | `787.18 ms` (최대 `29.34 ms`) | `591.62 ms` (최대 `18.39 ms`) | **-24.8% 누적 / 최대 -37.3%** |
| `App Deadline Missed` (앱 원인 쟁크 프레임) | `12 프레임` (947 중) | `5 프레임` (948 중) | **-58.3% 감소** |
| 전체 프레임 시간 P99 / 최대 (`android_frames`) | `59.31 ms` / `102.15 ms` | `36.00 ms` / `65.25 ms` | **P99 -39.3% / 최대 -36.1%** |
| 메인 스레드 CPU 점유 시간 (`sched`) | `3,024.15 ms` | `1,846.20 ms` | **-39.0% (`1.18초` 절감)** |
| `compose:lazy:prefetch:measure` 누적 시간 | `44.11 ms` (최대 `2.13 ms`) | `19.38 ms` (최대 `0.96 ms`) | **-56.1% 단축** |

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
<figcaption class="text-center pt-2 pb-2">순수 시스템 트레이스(`--preset=graphics`) 기준 비교. 앱 원인 쟁크(`App Deadline Missed`) 프레임의 최대 소요 시간도 102.15 ms에서 44.63 ms로 내려갔습니다.</figcaption>
</figure>

여기에 `--enable=compose.composition`만 따로 켜서 컴포저블 함수별로 몇 번 호출됐는지도 뽑아봤습니다.

| 컴포저블 | Before 실행 횟수 (누적 시간) | After 실행 횟수 (누적 시간) | 감소율 |
| --- | ---: | ---: | ---: |
| `StudyTimerScreen` | `1,018회` (`750.45 ms`) | `11회` (`32.87 ms`) | **-98.9%** |
| `TimerHeroSection` | `1,018회` (`213.22 ms`) | `4회` (`4.19 ms`) | **-99.6%** |
| `GoalInputAndErrorSection` | `1,018회` (`129.15 ms`) | `5회` (`18.95 ms`) | **-99.5%** |
| `TimerControlBar` (버튼·프리셋) | `321회` (`51.03 ms`) | `2회` (`2.03 ms`) | **-99.4%** |
| `ErrorStatusBanner` (에러 상태) | `164회` (`22.64 ms`) | `4회` (`5.37 ms`) | **-97.6%** |
| `ExpandableSessionCard` (카드) | `1,138회` (`50.31 ms` + 내부 `63.87 ms`) | `71회` (`64.53 ms`, 스크롤 최초 진입만) | **-93.8%** |
| `studyCardAccent` (`Modifier.composed`) | `1,138회` | `0회` (`Modifier.Node` 전환) | **-100%** |
| `SummaryBannerCard` | `257회` (`20.79 ms`) | `1회` (`0.37 ms`) | **-99.6%** |
| `FloatingTipPopup` | `62회` (`2.90 ms`) | `1회` (`1.03 ms`) | **-98.4%** |
| `SettingsGoalDialog` | `25회` (`1.60 ms`) | `1회` (`1.54 ms`) | **-96.0%** |

## 측정부터 바로 되지 않았던 두 가지 이유

사실 명령어 한 줄이면 트레이스가 바로 나올 줄 알았는데, `android profiler systemtrace`를 처음 돌릴 때 두 번 막혔습니다. 똑같이 CLI 프로파일러를 써보실 분이라면 여기서 시간을 꽤 아끼실 수 있을 것 같습니다.

### 기본 템플릿의 Compose BOM 버전에서는 트레이싱이 빠진다

`android create empty-activity`로 새 프로젝트를 만들면 Compose BOM이 `2026.03.01`로 들어갑니다. 이 상태에서 `android profiler systemtrace --enable=compose`를 실행했더니 아래 경고를 찍으면서 Compose 추적 옵션을 그냥 버리더라고요.

```text
Dropped options compose.composition, compose.recomposition:
'com.example.studytimer' uses the legacy Compose tracing (androidx.tracing:tracing-perfetto),
which isn't supported. Update to androidx.compose.runtime:runtime-tracing 1.13 or newer.
```

예전 `androidx.tracing:tracing-perfetto` 경로는 현재 Android CLI 프로파일러가 지원하지 않습니다. Gradle Wrapper `9.3.1`, AGP `9.1.0`, `compileSdk 37`과 함께 `compose-bom:2026.12.00`(`androidx.compose.runtime:runtime-tracing:1.13.1`)으로 올리고 나서야 컴포저블 이름별 슬라이스가 트레이스에 찍혔습니다. 덕분에 Compose 1.13에 추가된 `computedStateOf`도 이번 코드에서 바로 함께 써볼 수 있었습니다.

### `--enable=compose` 하나로 프레임 시간까지 같이 재면 수치가 왜곡된다

버전을 올린 뒤에는 `--enable=compose` 하나로 프레임 시간과 컴포저블 횟수를 한 번에 뽑으려 했습니다. 그런데 최적화 전 앱에 이 옵션을 걸었더니 트레이스 압축 파일 안의 `androidx-tracing-1.perfetto` 하나만 **159 MB**까지 커졌고, `Recomposer:recompose` 누적 시간이 38초, 최대 프레임이 `1,499 ms`로 튀었습니다.

왜 이렇게 부풀었을까요? `--enable=compose`는 함수 진입을 기록하는 `compose.composition`뿐만 아니라 재실행 사유를 세세하게 남기는 `compose.recomposition`까지 함께 켭니다. 초당 수백 번씩 리컴포지션이 도는 화면에서 매번 추적 문자열을 기록하다 보니, 로그를 남기는 비용 자체가 메인 스레드를 잡아먹으면서 프레임 시간까지 망가진 셈이죠.

그래서 측정을 두 번으로 나눴습니다.

```bash
# 1) 프레임·CPU·쟁크 측정: Compose 세부 추적을 끄고 그래픽 프리셋만 사용
android profiler systemtrace prepare --device=emulator-5554 \
  --package=com.example.studytimer --preset=graphics --launch --session=run_pure
android profiler systemtrace start --device=emulator-5554 --session=run_pure --output=pure.perfetto-trace
./run_scenario.sh
android profiler systemtrace stop --device=emulator-5554 --session=run_pure

# 2) 컴포저블별 호출 횟수 확인: compose.composition만 선택 활성화
android profiler systemtrace prepare --device=emulator-5554 \
  --package=com.example.studytimer --preset=graphics \
  --enable=compose.composition --launch --session=run_comp
```

프레임 드롭과 CPU 시간은 첫 번째 순수 트레이스에서 읽고, 어떤 함수가 몇 번 돌았는지만 두 번째 트레이스에서 확인하는 식입니다. 이렇게 분리해야 최적화 전후의 프레임 시간을 공정하게 비교할 수 있습니다.

## 화면 상단에서 읽던 50ms 타이머와 스크롤 상태를 아래로 내리기

측정 환경을 정리한 뒤 Android CLI로 두 스킬을 설치해 코드를 훑었습니다.

```bash
android skills add jetpack-compose-performance
android skills add android-profiler
```

`jetpack-compose-performance`는 상태·스냅샷부터 레이아웃, Lazy 리스트, 애니메이션, 이펙트, 그래픽, `Modifier.Node`까지 일곱 가지 범주로 나눠 코드를 점검하게 되어 있습니다.

가장 먼저 걸린 곳은 역시 화면 최상단인 `StudyTimerScreen`이었습니다. 처음 짠 코드에서는 `StudyTimerViewModel`이 50ms마다 바뀌는 `elapsedMillis`를 큰 `StudyTimerUiState` 하나에 묶어 매번 `copy()`로 내보냈고, 루트 컴포저블이 그 상태와 무한 반복 애니메이션, 스크롤 오프셋을 한자리에서 전부 읽고 있었습니다.

```kotlin
// 수정 전: 50ms 타이머 + 60fps 애니메이션 + 픽셀 단위 스크롤을 루트에서 한꺼번에 읽음
val uiState by viewModel.uiState.collectAsState()
val showScrollToTop = listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 120
val headerElevationDp = (listState.firstVisibleItemScrollOffset / 40f).coerceIn(0f, 8f)
val pulseAlpha by infiniteTransition.animateFloat(...)

val dateFormatter = SimpleDateFormat("MM/dd HH:mm", Locale.KOREA)
val filteredSessions = uiState.sessions.filter { ... }.sortedWith(...)
```

이러면 타이머를 아직 누르지 않은 대기 상태에서도 `pulseAlpha` 때문에 초당 60번씩 루트 컴포저블이 다시 실행됩니다. 타이머가 돌기 시작하면 매번 `SimpleDateFormat`을 새로 만들고 48개 세션을 필터링·정렬하는 작업까지 컴포지션 본문에서 반복되니, 19초 동안 `StudyTimerScreen` 호출에만 `750.45 ms`를 쓰게 됩니다.

수정은 상태를 읽는 위치와 그리는 단계를 분리하는 쪽으로 잡았습니다. `ViewModel`에서 `elapsedMillis: StateFlow<Long>`을 별도 스트림으로 떼어내 시간 숫자를 찍는 `TimerClockDigits`와 진행 링 `TimerProgressRing`만 구독하게 했고, 원형 링을 그리던 `Canvas`는 `Modifier.drawWithCache`로 바꿨습니다.

```kotlin
// 수정 후: 그라디언트와 눈금 Path는 크기가 바뀔 때만 캐시하고, 50ms 값은 Draw 단계에서만 읽음
Box(
    contentAlignment = Alignment.Center,
    modifier = Modifier
        .size(96.dp)
        .drawWithCache {
            val sweepBrush = Brush.sweepGradient(listOf(Color(0xFF3949AB), Color(0xFF00897B), Color(0xFF3949AB)))
            val tickPath = buildClockTicksPath(size, strokeWidth)
            onDrawBehind {
                val progress = ((elapsedState.value % totalTargetMillis).toFloat() / totalTargetMillis).coerceIn(0f, 1f)
                drawCircle(color = Color(0xFFE2E8F0), style = trackStroke)
                drawArc(brush = sweepBrush, startAngle = -90f, sweepAngle = (progress * 360f).coerceAtLeast(6f), useCenter = false, style = arcStroke)
                drawPath(tickPath, color = Color(0xFF94A3B8), style = tickStroke)
            }
        },
)
```

`elapsedState.value`를 `onDrawBehind` 람다 안에서만 읽으면 50ms마다 값이 바뀌어도 Composition과 Layout 단계는 건너뛰고 그리기만 다시 수행합니다. 깜박이는 상태 점과 스크롤에 따라 진해지는 상단 그림자도 `Modifier.graphicsLayer { ... }`로 옮겼고, 4개뿐인 시간 프리셋 칩을 굳이 감싸고 있던 `LazyRow`도 일반 `Row`로 바꿨습니다. `TimerProgressRing`의 컴포지션 횟수가 시나리오 내내 딱 **1회**로 끝난 이유가 여기에 있습니다.

## 입력 검증의 Backwards Write와 `computedStateOf`가 맞는 자리

목표 입력창과 에러 배너 쪽에는 한 프레임 안에서 상태를 읽은 직후 다시 쓰는 코드가 들어 있었습니다. Compose 공식 문서에서 경고하는 [Backwards Write](https://developer.android.com/develop/ui/compose/performance/backwards-write) 패턴입니다.

```kotlin
// 수정 전: 컴포지션 도중 읽은 상태를 그 자리에서 다시 덮어씀 (Read -> Write)
val displayedValidationCount = validationEventCount
if (goalValidationError != lastObservedError) {
    lastObservedError = goalValidationError
    if (goalValidationError != null) validationEventCount = displayedValidationCount + 1
}
...
Surface(modifier = Modifier.offset(x = shakeOffsetDp.dp)) {
    Icon(..., modifier = Modifier.alpha(pulseAlpha))
}
```

단순 문자열 길이 검사인데도 `produceState`와 `snapshotFlow`로 코루틴을 띄우고 있었고, 검증 에러가 바뀔 때마다 컴포지션 본문에서 `validationEventCount`를 읽고 곧바로 `+ 1`을 다시 썼습니다. 이미 읽힌 상태를 같은 패스에서 수정하니 바로 다음 리컴포지션을 스스로 예약하는 꼴이 됩니다. 배너가 좌우로 흔들리는 `Modifier.offset(x = shakeOffsetDp.dp)`와 아이콘 투명도를 바꾸는 `Modifier.alpha(pulseAlpha)`까지 매 프레임 컴포지션을 깨우고 있었죠.

검증 횟수를 올리는 코드는 `ViewModel`의 입력·저장 이벤트 핸들러(`onGoalQueryChange`, `saveGoalOrRecordSession`) 안으로 옮겨 컴포지션 중 쓰기를 없앴습니다. 흔들림 이동은 람다를 받는 `Modifier.offset { IntOffset(x = shakeOffsetPxState.value.roundToInt(), y = 0) }`로 Layout 단계에 미루고, 아이콘 깜박임은 `Modifier.graphicsLayer { alpha = errorPulseState.value }`로 넘겼습니다.

여기서 눈여겨본 API는 Compose 1.13에 새로 들어온 **`computedStateOf`**였습니다. 보통 스크롤 위치로 맨 위로 가기 버튼의 노출 여부를 결정할 때 `derivedStateOf`를 많이 쓰는데, `jetpack-compose-performance` 가이드는 두 API의 역할을 꽤 명확하게 구분합니다.

쉽게 얘기해서 `derivedStateOf`는 계산 결과를 캐시하는 대신 입력 상태가 자주 바뀔 때 캐시를 비우고 스냅샷 의존성을 갱신하는 비용이 붙습니다. 반대로 `computedStateOf`는 값을 캐시하지 않고 읽힐 때마다 식을 다시 계산하는 대신, 무효화 경로가 훨씬 가볍습니다. 그래서 `listState.firstVisibleItemIndex > 0`이나 짧은 문자열 조건식처럼 계산 자체는 가볍고 한 컴포지션 패스에서 한두 번만 읽히는 값에는 `computedStateOf`가 더 잘 맞습니다. 필터링·정렬처럼 계산 비용이 크거나 여러 곳에서 반복해 읽는 값은 `ViewModel`에서 입력이 바뀔 때만 계산하도록 빼두었습니다.

## 좌표 추적 팝업과 펼쳐지는 `LazyColumn` 카드 손보기

상단 정보 버튼을 눌렀을 때 뜨는 플로팅 팁 팝업은 처음에 `Modifier.onGloballyPositioned`로 버튼 좌표를 `MutableState<IntOffset>`에 저장해두고, 그 값으로 화면 루트에 팝업 레이어를 띄우고 있었습니다. 레이아웃이 잡힌 뒤에 상태가 바뀌니 첫 표시가 한 프레임 밀리고 불필요한 리컴포지션까지 따라옵니다. 이 부분은 버튼과 같은 `Box` 안에 `Popup(alignment = Alignment.TopEnd, offset = IntOffset(0, popupOffsetY))`을 두는 방식으로 바꿔 좌표 상태 자체를 지웠습니다. 열려 있는 동안 타이머 틱마다 전체가 25번씩 다시 그려지던 목표 설정 `Dialog`도 경과 시간을 표시하는 작은 텍스트 컴포저블만 따로 떼어냈습니다.

가장 손이 많이 간 곳은 48개 학습 세션 카드를 보여주는 `LazyColumn`이었습니다. 수정 전 리스트 쪽에서 비용을 키우던 원인을 추려보면 이렇습니다.

`items(filteredSessions)`에 `key`와 `contentType`을 넘기지 않아 필터가 바뀔 때 슬롯 재사용이 깨졌고, 각 카드 안에서 순번을 구하려고 `filteredSessions.indexOf(session)`를 호출해 `O(N²)` 탐색을 돌리고 있었습니다. 펼침 상태도 `mutableStateListOf<Long>()` 하나에 담아두고 리스트 스코프에서 `expandedIds.contains(session.id)`를 바로 읽다 보니, 카드 하나만 펼쳐도 화면에 보이는 형제 카드가 전부 무효화됐습니다. 게다가 카드마다 사실상 쓰지 않는 `BoxWithConstraints`, 서브컴포지션을 일으키는 [`Modifier.composed`](https://developer.android.com/develop/ui/compose/custom-modifiers-node)(`studyCardAccent`), 프리페치 시점마다 코루틴을 만들었다 취소하는 `LaunchedEffect(session.id)`, 매번 `Brush`와 `Path`를 새로 할당하는 집중도 막대 `Canvas`까지 겹쳐 있었습니다.

먼저 리스트는 `itemsIndexed`에 원시 타입 `key = { _, it -> it.id }`와 `contentType = { _, it -> it.type }`을 지정해 순번 조회와 재사용을 잡았습니다. 펼침 상태는 불변 `Set<Long>`(`mutableStateOf(emptySet())`)으로 바꾸고, 각 카드 안에서는 자기 ID의 펼침 여부가 달라질 때만 반응하도록 `remember(session.id, isExpandedProvider) { computedStateOf { isExpandedProvider() } }`로 구독 범위를 좁혔습니다. 이렇게 해두면 1번 카드를 펼칠 때 2번, 3번 카드는 아예 재실행되지 않습니다.

카드마다 붙어 있던 `BoxWithConstraints`는 걷어내고 `LocalContext`와 `LocalDensity`는 리스트 바깥 상단에서 한 번만 읽어 내려보냈습니다. 노출 집계용으로 넣어뒀던 `LaunchedEffect(session.id)`는 코루틴 오버헤드가 없는 `Modifier.onVisibilityChanged(minFractionVisible = 0.5f, minDurationMs = 500L)`로 바꿨고, 카드 왼쪽 강조선과 테두리를 그리던 `Modifier.composed`는 [`Modifier.Node`](https://developer.android.com/develop/ui/compose/custom-modifiers#implement-custom) 기반의 `DrawModifierNode`로 옮겼습니다.

```kotlin
// 수정 후: Modifier.Node로 서브컴포지션을 없애고 Draw 단계에서만 펼침 테두리를 그림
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
        drawRect(
            color = accentColor,
            topLeft = Offset(0f, 18f),
            size = Size(width = 8f, height = (size.height - 36f).coerceAtLeast(0f)),
        )
    }
}
```

이 정리 덕분에 `ExpandableSessionCard` 호출이 `1,138회`에서 스크롤 중 화면에 처음 들어오는 횟수 수준인 `71회`로 내려갔고, `compose:lazy:prefetch:measure` 누적 시간도 `44.11 ms`에서 `19.38 ms`로 반 이상 줄었습니다.

## 리스트 모델에 `ImmutableList`와 `@Immutable`을 새로 붙이지 않은 이유

리팩터링을 시작하기 전에는 `StudySessionItem` 안의 `checklist: List<String>`이나 `StudyTimerUiState`의 `sessions: List<StudySessionItem>`을 결국 `ImmutableList`로 바꾸고 `@Immutable`을 달아야 할 거라고 예상했습니다. 그동안 Compose 최적화를 다룰 때 거의 습관처럼 해오던 작업이니까요.

그런데 `jetpack-compose-performance` 스킬의 Stability 항목을 읽어보니 기준이 꽤 달랐습니다. [Strong Skipping Mode](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)가 기본으로 켜진 현재 Compose 컴파일러에서는 표준 `kotlin.collections.List`를 포함한 불안정(unstable) 파라미터도 **인스턴스 참조 비교(`===`, `O(1)`)**로 바로 스킵합니다.

만약 `LazyColumn`에 내려보내는 큰 리스트 모델을 `ImmutableList`로 감싸거나 컬렉션이 든 클래스에 `@Immutable`·`@Stable`을 붙여 안정 타입으로 강제하면 어떻게 될까요? 컴파일러가 참조 비교 대신 구조적 동등성 검사(`.equals()`)를 택하면서, 비교가 일어날 때마다 리스트 원소를 순회하는 `O(N)` 비용이 생깁니다. 부모에서 자식 컴포저블로 `ImmutableList`를 풀어서 전달하기라도 하면 한 프레임 안에서 같은 리스트를 여러 번 순회할 수도 있습니다.

물론 기존 코드에서 배지 서너 개짜리 작은 모델이나 일반 컴포넌트에 이미 붙어 있는 `@Immutable`까지 일부러 찾아다니며 떼어낼 필요는 없습니다. 다만 큰 데이터셋을 다루는 Lazy 리스트의 성능을 잡겠다며 `List<T>`를 `ImmutableList<T>`로 갈아끼우는 작업은 이제 득보다 실이 되기 쉽습니다. 이번 After 코드에도 `@Immutable`, `@Stable`, `ImmutableList`는 하나도 추가하지 않았는데, 상태 읽는 위치를 좁히고 단계(Composition·Layout·Draw)를 나누는 것만으로 전체 리컴포지션 호출의 90.7%가 사라졌습니다.

## 스크롤 쟁크가 사라진 뒤에도 남은 5프레임은 무엇일까?

앞의 표에서 앱 원인 쟁크(`App Deadline Missed`)는 12프레임에서 5프레임으로 줄었습니다. 완벽하게 0이 되지 않고 남은 5프레임은 어디서 생겼는지 궁금해 Perfetto의 `android_frames`와 `actual_frame_timeline_slice`를 시간순으로 조회해봤습니다.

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

최적화 전 12개 쟁크 프레임 가운데 **10개**는 카드를 펼치면서 `LazyColumn`을 빠르게 스크롤하던 **9.0초~10.0초 구간**에 다닥다닥 붙어 있었습니다(`102.15 ms`, `71.69 ms`, `70.35 ms`, `68.62 ms` 등). 스크롤 프리페치 도중에 `BoxWithConstraints`, `Modifier.composed`, `indexOf` 탐색, 그리고 50ms 타이머 리컴포지션이 한꺼번에 겹치면서 메인 스레드가 프레임 마감 시간을 넘긴 것이죠.

최적화 후에는 이 9~10초 스크롤 구간의 쟁크가 **0건**이 됐습니다. 남아 있던 5프레임(최대 `44.63 ms`)은 3.07초, 4.54초, 4.65초, 5.01초처럼 소프트 키보드(IME)가 열리고 닫히며 창 크기가 다시 잡히는 시점과, 10.34초에 설정 `Dialog`의 새 윈도우가 처음 생성되는 순간에 찍힌 프레임들이었습니다.

한 가지 더 재밌었던 수치는 RenderThread CPU 시간입니다. 메인 스레드 CPU 시간은 `3,024.15 ms`에서 `1,846.20 ms`로 `1.18초` 줄었는데, RenderThread CPU 시간은 Before `5,457.6 ms`, After `5,760.1 ms`로 거의 그대로였습니다. 화면에 보이는 시각 효과(60fps로 깜박이는 점, 초당 20번 갱신되는 원형 링, 스크롤되는 카드)를 똑같이 유지했으니 GPU와 RenderThread가 실제로 그려야 할 픽셀 일감은 같고, 그 그림을 준비하느라 메인 스레드에서 낭비하던 Composition·Layout·Draw 기록 비용만 걷어낸 결과입니다.

## 직접 고치고 재보면서 달라진 기준

예전에는 Compose 화면이 버벅이면 "어느 모델이 Unstable로 잡혔지?"부터 찾곤 했습니다. 이번에 Android CLI 스킬과 Perfetto 트레이스를 같이 돌려보니 손대야 할 순서가 꽤 선명해졌습니다.

어노테이션을 덧대기 전에 타이머나 스크롤, 무한 애니메이션처럼 자주 바뀌는 값을 루트 컴포저블이 들고 있지 않은지부터 확인하고, 그리기만 바뀌는 값은 `drawWithCache`나 `graphicsLayer`로 밀어 넣는 편이 체감 효과가 훨씬 컸습니다. 그리고 Perfetto로 전후를 비교할 때는 `--enable=compose` 계측 부하가 프레임 수치를 흔들지 않도록 그래픽 프리셋 트레이스와 `compose.composition` 트레이스를 나눠 찍는 습관을 들여둘 만합니다.

다음에는 같은 샘플 앱에 Baseline Profile까지 적용해볼 생각입니다. 리컴포지션 정리만으로는 남아 있던 초기 IME 전환과 다이얼로그 첫 생성 구간의 5프레임(`35~44 ms`)이 JIT 컴파일 비용까지 덜어냈을 때 어디까지 내려가는지도 같이 비교해볼 만합니다.

## 참고 자료

- [Compose 성능 - Backwards Writes 피하기 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/backwards-write)
- [Strong Skipping Mode 안내 (Android Developers)](https://developer.android.com/develop/ui/compose/performance/stability/strongskipping)
- [커스텀 Modifier와 `Modifier.Node` 구현 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers)
- [`Modifier.composed`에서 `Modifier.Node`로 이전하기 (Android Developers)](https://developer.android.com/develop/ui/compose/custom-modifiers-node)

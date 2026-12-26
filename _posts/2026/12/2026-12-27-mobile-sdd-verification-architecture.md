---
layout: post
title: "[AI/Mobile] 모바일 SDD 구현 이후의 검증 설계: 양 OS 정합성·라이프사이클 카오스·UI 매트릭스를 나누는 사고방식"
display_title: "모바일 SDD 구현 이후의 검증 설계와 SDD Lint 가설"
heading_title: "모바일 SDD 구현 이후의 검증 설계: 양 OS 정합성·라이프사이클 카오스·UI 매트릭스를 나누는 사고방식"
topic_label: "AI · Mobile"
description: "모바일 SDD에서 코드 생성 이후 남는 양 OS 의미론 차이, 라이프사이클 카오스, 파편화 UI 매트릭스 문제를 LLM 호출에만 기대지 않고 SDD Lint 계층으로 쪼개 다루는 설계 가설을 정리합니다."
date: 2026-12-27T01:05:00+09:00
categories:
  - Software Engineering
  - Android
related_posts:
  - /posts/android-inapp-mcp-server-agent-testing/
  - /posts/android-apksim-multi-instance-benchmark/
  - /posts/rework-tax-ai-context-loss/
tags:
  - AI Agent
  - SDD
  - Android
  - iOS
  - MCP
  - Software Architecture
  - Testing
---

저는 요즘 Claude Code나 Codex에게 기능 스펙을 먼저 쥐여주고 모바일 코드를 짜게 하는 SDD(Spec-Driven Development, 스펙 주도 개발) 흐름을 계속 만지작거리고 있는데요, 막상 해보니 코드를 뽑아내는 시간보다 그 결과물이 스펙대로 도는지 확인하는 데 손이 훨씬 더 많이 갔습니다.

얼마 전에도 병렬 테스트 속도를 높여 보려고 [`apksim` 멀티 인스턴스 환경](/posts/android-apksim-multi-instance-benchmark/)을 재보고, 앱 바깥 UI 자동화로 재현하기 까다로운 에러 분기를 건드리려고 [Android `debug` 빌드 안에 MCP 서버(`inapp-mcp`)](/posts/android-inapp-mcp-server-agent-testing/)를 심어 봤습니다. 실행 속도와 단일 앱 내부 제어는 어느 정도 손에 잡혔는데, 스펙 기반 개발을 모바일 전반으로 넓히려니 더 근본적인 질문이 남더라고요.

스펙 문서대로 에이전트가 Kotlin과 Swift 코드를 다 작성했다고 해서, 그 코드가 두 모바일 OS 위에서 스펙 의도대로 동작한다는 걸 어떻게 적은 비용으로 확인할 수 있을까요?

오늘은 이 문제를 다 풀린 정답처럼 이야기하기보다, 모바일 OS의 제약을 전제로 검증 문제를 어떤 사고방식으로 쪼개고 **SDD Lint** 계층으로 묶으려 하는지 제 설계 가설을 설명해보겠습니다.

> 필자는 아래의 크로스-OS 차분 검증과 3계층 SDD Lint를 이미 완성된 도구의 실측 보고서로 적는 것이 아닙니다, Android용 `inapp-mcp`와 개인적으로 프로토타이핑 중인 스펙 검증기(`mobile-spec-lint`)를 다듬다가 마주친 빈틈을 앞으로 어떻게 메울지 정리해 둔 중간 설계 노트에 가깝습니다.

---

## 1. 에이전트와 VLM에게 검증을 통째로 맡기면 왜 막힐까

처음 떠올리기 쉬운 방법은 시뮬레이터를 띄워 두고 코딩 에이전트와 VLM(시각 언어 모델)에게 화면 조작과 판정을 전부 맡기는 방식입니다. 사람이 눈으로 보듯 화면을 찍어 넘기면 알아서 버그를 찾아줄 것 같지만, PR마다 돌아야 하는 검증 루프로 가져가면 세 가지 벽에 바로 부딪힙니다.

### 1-1 호출 비용과 판정 흔들림이 매 반복마다 쌓인다

에이전트가 코드를 고치고 검증하는 루프는 한 번으로 끝나지 않습니다. 매 수정마다 수십 장의 스크린샷과 로그를 모델에 넘기면 토큰 비용과 대기 시간이 빠르게 불어납니다. 더 골치 아픈 건 판정이 매번 조금씩 흔들린다는 점입니다. 같은 화면을 두고도 실행할 때마다 모델 말이 달라지면, 에이전트가 버그를 제대로 고친 건지 이번 판정만 우연히 너그러웠던 건지 알 수가 없죠.

### 1-2 해피패스 화면 한 장에는 OS의 개입이 드러나지 않는다

시뮬레이터에서 네트워크가 쾌적하고 앱 프로세스가 살아 있을 때 찍은 `1.0x` 기본 글꼴 화면은 얌전합니다. 실제 모바일 기기에서는 백그라운드로 내려간 직후 OS가 프로세스를 회수하고, 토큰이 만료된 순간 요청 여러 개가 동시에 겹치며, 시스템 글꼴이 `200%`로 커진 상태에서 소프트 키보드(IME)가 입력창을 덮어버립니다. 정상 경로 스크린샷 한 장으로는 이 개입을 관측조차 못 하죠.

### 1-3 스펙에 적히지 않은 전제는 AI도 검사할 기준이 없다

[이전 rework tax 글](/posts/rework-tax-ai-context-loss/)에서 가장 비싼 컨텍스트 손실로 '애초에 어디에도 적혀 있지 않은 결정'을 꼽았는데요, 검증에서도 똑같은 일이 벌어집니다. 프로세스가 죽었을 때 어느 입력값을 살려야 하는지, 로그아웃 직후 뒤늦게 도착한 이전 세션의 응답을 어떻게 처리해야 하는지가 스펙에 비어 있으면 검증 에이전트도 무엇을 실패로 판정해야 할지 알 길이 없습니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="sdd-svg" viewBox="0 0 860 350" role="img" aria-label="스펙 기반 코드 생성과 해피패스 시뮬레이터 실행 바깥에서 개입하는 세 가지 모바일 OS 현실을 보여주는 구조도" style="width:100%;min-width:660px;height:auto;display:block;">
  <style>
    .sdd-svg { --svg-red: #b91c1c; --svg-green: #047857; --svg-amber: #b45309; }
    @media (prefers-color-scheme: dark) {
      html:not([data-mode="light"]) .sdd-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; }
    }
    html[data-mode="dark"] .sdd-svg { --svg-red: #f87171; --svg-green: #34d399; --svg-amber: #fbbf24; }
  </style>
  <rect x="4" y="4" width="852" height="342" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <rect x="190" y="24" width="480" height="68" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--link-color, #0056b2)" stroke-width="1.5"/>
  <text x="430" y="52" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="16" font-weight="700">Feature Spec → AI 생성 모바일 코드</text>
  <text x="430" y="75" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12.5">해피패스 시뮬레이터 1회 실행 (1.0x 글꼴 · 생존 프로세스 · 정상 응답)</text>
  <line x1="330" y1="92" x2="153" y2="164" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.4"/>
  <line x1="430" y1="92" x2="430" y2="164" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.4"/>
  <line x1="530" y1="92" x2="707" y2="164" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.4"/>
  <line x1="44" y1="122" x2="816" y2="122" stroke="var(--svg-amber)" stroke-width="1.5" stroke-dasharray="7 5"/>
  <rect x="304" y="109" width="252" height="26" rx="13" fill="var(--card-bg, #ffffff)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="430" y="126" text-anchor="middle" fill="var(--svg-amber)" font-size="12.5" font-weight="700">해피패스 검수선 바깥의 OS 개입</text>
  <rect x="20" y="166" width="266" height="156" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.3"/>
  <text x="36" y="196" fill="var(--link-color, #0056b2)" font-size="14.5" font-weight="700">① 양 OS 의미론 간극</text>
  <text x="36" y="224" fill="var(--text-color, #2f353d)" font-size="12.5">· LifecycleOwner ↔ ScenePhase</text>
  <text x="36" y="248" fill="var(--text-color, #2f353d)" font-size="12.5">· GC ↔ ARC / 클로저 순환참조</text>
  <text x="36" y="272" fill="var(--text-color, #2f353d)" font-size="12.5">· Coroutines ↔ Swift 6 Actor</text>
  <text x="36" y="296" fill="var(--text-color, #2f353d)" font-size="12.5">· SavedStateHandle ↔ 상태 복원</text>
  <rect x="297" y="166" width="266" height="156" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.3"/>
  <text x="313" y="196" fill="var(--svg-amber)" font-size="14.5" font-weight="700">② 라이프사이클 · 네트워크 카오스</text>
  <text x="313" y="224" fill="var(--text-color, #2f353d)" font-size="12.5">· Process Death / iOS Jetsam 종료</text>
  <text x="313" y="248" fill="var(--text-color, #2f353d)" font-size="12.5">· 오프라인 로컬 큐 재동기화 충돌</text>
  <text x="313" y="272" fill="var(--text-color, #2f353d)" font-size="12.5">· 401 만료 동시 요청(Refresh 경합)</text>
  <text x="313" y="296" fill="var(--text-color, #2f353d)" font-size="12.5">· 콜드 스타트 딥링크 · Doze 제약</text>
  <rect x="574" y="166" width="266" height="156" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.3"/>
  <text x="590" y="196" fill="var(--svg-green)" font-size="14.5" font-weight="700">③ 파편화 UI · 접근성 매트릭스</text>
  <text x="590" y="224" fill="var(--text-color, #2f353d)" font-size="12.5">· 시스템 글꼴 200% (Dynamic Type)</text>
  <text x="590" y="248" fill="var(--text-color, #2f353d)" font-size="12.5">· Safe Area · Edge-to-Edge · IME</text>
  <text x="590" y="272" fill="var(--text-color, #2f353d)" font-size="12.5">· Compact · Foldable · Tablet · RTL</text>
  <text x="590" y="296" fill="var(--text-color, #2f353d)" font-size="12.5">· TalkBack / VoiceOver 포커스 순회</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">스펙 기반 코드가 해피패스 시뮬레이터를 통과한 뒤에도 실행 시점에 개입하는 세 가지 모바일 OS 변수.</figcaption>
</figure>

그래서 질문을 바꿔야 했습니다. AI에게 테스트를 더 많이 시키는 방법이 아니라, 이 세 가지 문제를 어디까지 결정론적 규칙과 프로토콜로 가두고 AI 호출은 맨 마지막 어디에만 남겨둘지 먼저 나누는 쪽으로요.

---

## 2. 양 OS 정합성은 코드 번역으로 맞춰지지 않는다

모바일 팀이 Kotlin/Compose와 Swift/SwiftUI 두 코드베이스를 함께 운영할 때 겪는 기능 드리프트와 이중 QA는 익숙한 구조적 비용입니다. 한쪽 OS에 먼저 머지된 PR을 반대편 OS로 옮기는 에이전트를 만든다고 해보죠. 이때 코드를 줄 단위로 번역하게 시키면 겉모양은 비슷해도 실행 모델이 어긋납니다.

| 다루는 문제 | Android (Kotlin / Compose) | iOS (Swift / SwiftUI) | 단순 번역 시 어긋나는 지점 |
| --- | --- | --- | --- |
| 화면 생명주기 | `LifecycleOwner`, `repeatOnLifecycle` | `ScenePhase`, `.task` | 백그라운드 전환 시 구독 해제·재시작 시점 불일치 |
| 메모리 수명 | GC 기반 회수 | ARC, `[weak self]` | 장기 스트림·델리게이트 클로저의 순환참조 누수 |
| 동시성과 격리 | Coroutines, `Flow`, `collectLatest` | Swift 6 `Actor`, `Sendable`, `Task` | `await` 서스펜션 전후 `Actor` 재진입(reentrancy) 상태 변경 |
| 프로세스 복원 | `SavedStateHandle`, `rememberSaveable` | `@SceneStorage`, State Restoration | 프로세스 회수 뒤 복원되는 키 집합과 초기 화면 분기 차이 |

개인적으로는 이 간극을 메우려면 프롬프트에 "관용적인 네이티브 코드로 옮겨줘"라고 적는 대신, 스펙 안에 **플랫폼 의미론 계약(Platform Semantics Contract)**을 먼저 못 박아 두는 편이 맞다고 봅니다. 새 요청이 들어올 때 이전 요청을 취소할지(`cancel_previous`), 세션이 바뀐 뒤 도착한 응답을 버릴지(`ignore_stale_session`), 프로세스 회수 뒤 복원할 키가 무엇인지를 스펙에서 정해 주면, 각 OS 에이전트는 자기 플랫폼 방식대로 그 계약을 구현하면 되니까요.

### 양쪽 결과만 바로 맞대면 공통 결함이 차이 0으로 숨는다

구현이 끝난 두 앱을 비교할 때 흔히 빠지는 함정이 있습니다. Android와 iOS 결과물을 곧바로 맞대어 차이(diff)만 보는 방식입니다.

만약 스펙의 모호한 문장을 양쪽 에이전트가 똑같이 잘못 해석했거나, 아예 같은 예외 처리를 빼먹었다면 어떻게 될까요? 두 앱은 똑같이 틀린 동작을 내놓고, 양 OS 간 차이는 `0`으로 찍힙니다. 차분 검증만 믿고 통과 판정을 내리면 스펙 위반이 그대로 묻히는 셈이죠.

그래서 판정 순서는 항상 **2-Pass**로 고정해야 한다고 봅니다.

1. **Pass 1 (개별 스펙 적합성)**: Android와 iOS가 각각 승인된 스펙의 단언 조건을 통과하는지 따로 검사합니다.
2. **Pass 2 (크로스-OS 차분 검증)**: 두 앱 모두 스펙 기준을 통과한 뒤에야, 양쪽에서 수집한 실행 기록을 맞대어 불일치가 없는지 대조합니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="sdd-svg" viewBox="0 0 860 390" role="img" aria-label="양 OS만 직접 비교할 때 공통 결함이 차이 0으로 통과하는 맹점과, 스펙 개별 검증 뒤 행동 트레이스를 대조하는 2-Pass 구조를 비교한 도식" style="width:100%;min-width:660px;height:auto;display:block;">
  <rect x="4" y="4" width="852" height="382" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <rect x="24" y="24" width="386" height="342" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-red)" stroke-width="1.4"/>
  <text x="46" y="56" fill="var(--svg-red)" font-size="15.5" font-weight="700">1-Pass 직접 비교의 맹점</text>
  <text x="46" y="80" fill="var(--text-muted-color, #656d76)" font-size="12.5">스펙 대조 없이 두 OS 출력만 바로 비교할 때</text>
  <rect x="46" y="116" width="142" height="72" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="117" y="146" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="14" font-weight="700">Android 실행</text>
  <text x="117" y="170" text-anchor="middle" fill="var(--svg-red)" font-size="12.5">조건 C 누락</text>
  <rect x="246" y="116" width="142" height="72" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="317" y="146" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="14" font-weight="700">iOS 실행</text>
  <text x="317" y="170" text-anchor="middle" fill="var(--svg-red)" font-size="12.5">조건 C 동일 누락</text>
  <line x1="188" y1="152" x2="246" y2="152" stroke="var(--svg-red)" stroke-width="1.8"/>
  <line x1="217" y1="152" x2="217" y2="236" stroke="var(--svg-red)" stroke-width="1.6"/>
  <rect x="86" y="236" width="262" height="86" rx="10" fill="var(--card-bg, #ffffff)" stroke="var(--svg-red)" stroke-width="1.4" stroke-dasharray="6 4"/>
  <text x="217" y="268" text-anchor="middle" fill="var(--svg-red)" font-size="15" font-weight="700">양 OS 차이(Diff) = 0</text>
  <text x="217" y="294" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">공통 결함이 정상 패리티로 오판됨</text>
  <rect x="434" y="24" width="402" height="342" rx="12" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="456" y="56" fill="var(--svg-green)" font-size="15.5" font-weight="700">설계 가설: 2-Pass 스펙 + 차분 검증</text>
  <text x="456" y="80" fill="var(--text-muted-color, #656d76)" font-size="12.5">스펙 적합성을 먼저 잠근 뒤 정규화 트레이스를 대조</text>
  <rect x="530" y="98" width="210" height="46" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--link-color, #0056b2)" stroke-width="1.4"/>
  <text x="635" y="126" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="14" font-weight="700">승인된 Feature Spec</text>
  <line x1="585" y1="144" x2="532" y2="178" stroke="var(--link-color, #0056b2)" stroke-width="1.5"/>
  <line x1="685" y1="144" x2="738" y2="178" stroke="var(--link-color, #0056b2)" stroke-width="1.5"/>
  <rect x="456" y="178" width="164" height="68" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="538" y="205" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">Pass 1: Android</text>
  <text x="538" y="227" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">apksim + inapp-mcp</text>
  <rect x="650" y="178" width="164" height="68" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="732" y="205" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">Pass 1: iOS</text>
  <text x="732" y="227" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">simctl + NWListener</text>
  <line x1="538" y1="246" x2="600" y2="276" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="732" y1="246" x2="670" y2="276" stroke="var(--svg-green)" stroke-width="1.6"/>
  <rect x="476" y="276" width="318" height="72" rx="10" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="635" y="305" text-anchor="middle" fill="var(--svg-green)" font-size="14.5" font-weight="700">Pass 2: 정규화 행동 트레이스 Diff == 0</text>
  <text x="635" y="329" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">도메인 상태 전이 · 에러 분기 · 애널리틱스 시퀀스</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">양 OS 간 차이만 비교하면 공통 누락을 놓칩니다. 각 OS를 스펙에 먼저 대조한 뒤 정규화된 행동 트레이스를 비교해야 합니다.</figcaption>
</figure>

### 그러면 Pass 2에서는 무엇을 비교해야 할까?

Material 3를 따르는 Android와 HIG를 따르는 iOS는 픽셀이 다른 게 정상입니다. 화면 픽셀을 억지로 맞추려 들면 네이티브다운 UI를 망치거나 의미 없는 오탐에 시달리게 됩니다.

두 OS에서 정말 `100%` 일치해야 하는 건 화면 생김새가 아니라 **동일한 네트워크 모킹과 이벤트 시퀀스를 넣었을 때의 행동 기록**입니다.

현재 Android용으로 만든 `inapp-mcp`는 디버그 빌드 내부의 로컬 루프백 소켓에서 모킹과 상태 조회 액션을 JSON으로 처리하는데요, 이 프로토콜 스키마를 OS 중립으로 고정해 두면 iOS 쪽도 무거운 외부 의존성 없이 기본 `Network.framework`(`NWListener`)와 `URLProtocol` 조합만으로 같은 인터페이스를 맞출 수 있습니다. 앱 내부에는 최소한의 로컬 HTTP 액션 엔드포인트만 두고, `apksim`과 `simctl`에 같은 시나리오를 동시 주입하는 오케스트레이터는 호스트에 한 벌만 두는 구상입니다.

양쪽 앱이 아래처럼 플랫폼 고유 노이즈(절대 시각, 메모리 주소, 뷰 좌표)를 걷어낸 정규화 트레이스를 내보내면, 차분 검증은 LLM 없이도 단순 JSON 비교로 끝납니다.

```json
{
  "scenario": "checkout_submit_insufficient_balance",
  "steps": [
    { "seq": 1, "kind": "state", "key": "checkout.phase", "value": "SUBMITTING" },
    { "seq": 2, "kind": "network_mock", "endpoint": "POST /api/v1/payments", "status": 422 },
    { "seq": 3, "kind": "error", "code": "PAYMENT_INSUFFICIENT_BALANCE", "retryable": false },
    { "seq": 4, "kind": "state", "key": "checkout.phase", "value": "PAYMENT_METHOD_REQUIRED" },
    { "seq": 5, "kind": "analytics", "event": "payment_failed", "params": { "reason": "insufficient_balance" } }
  ]
}
```

*(설계 중인 OS 중립 트레이스 봉투의 축약 예시입니다.)*

물론 이런 트레이스 대조도 앱이 처음부터 끝까지 얌전히 살아 있을 때 이야기입니다. 실행 한가운데서 OS가 프로세스를 죽이거나 토큰이 만료되면 재현 시점 자체가 매번 흔들리니까요.

---

## 3. 라이프사이클 카오스는 멈춰 세운 경계에서 주입한다

에이전트가 생성한 모바일 코드는 앱이 생존해 있는 해피패스에서는 매끄럽게 돌아가지만, 실제 기기에서 터지는 장애는 대부분 흐름 한가운데를 끊고 들어옵니다.

- Android의 Process Death(`am kill`, `dont_keep_activities`)와 iOS의 백그라운드 서스펜션·Jetsam 재기동
- 3G 지연, 패킷 유실, Captive Portal, 오프라인에서 쌓인 로컬 큐가 온라인 전환 시 부딪히는 동기화 충돌
- Access Token이 만료된 시점에 여러 API가 동시에 나가면서 터지는 `401` 갱신 경합(refresh race)
- 앱이 완전히 내려간 상태에서 푸시 알림이나 딥링크로 곧장 하위 화면에 진입하는 콜드 스타트
- Doze, App Standby, `WorkManager`, `BGTaskScheduler`처럼 OS가 백그라운드 실행 시점을 늦추거나 회수하는 제약

### 무작위 타이밍에 흔드는 테스트는 왜 에이전트에게 독이 될까?

이런 상황을 테스트하려고 시나리오 중간에 무작위 `sleep`을 걸고 프로세스를 죽이거나 네트워크를 끊으면 어떻게 될까요? 버그가 한 번 잡히더라도 다음 실행에서 똑같은 타이밍에 재현되지 않습니다.

사람이 디버깅할 때도 괴롭지만, 에이전트 루프에서는 치명적입니다. 에이전트가 코드를 고친 뒤 재실행해서 초록불이 떴을 때, 실제로 경합 조건이 해결된 건지 아니면 이번에는 프로세스 종료 신호가 응답 도착보다 10ms 늦게 들어가서 비켜간 건지 판별할 방법이 없거든요.

### 응답을 붙잡아 둔 체크포인트에 시드로 꽂아 넣기

카오스 검증을 에이전트 루프 안에서 돌리려면, 카오스를 '무작위 시각'이 아니라 **멈춰 세운 결정적 경계(checkpoint)와 시드(seed)** 위에 걸어야 합니다.

여기서도 `inapp-mcp`의 **Hold & Release(응답 보류 및 해제)** 메커니즘이 꽤 유용한 동기화 도구가 됩니다. 요청 A가 서버로 나간 직후 모킹 레이어가 응답을 `HELD` 상태로 붙잡아 두면, 앱은 정확히 '비동기 요청이 진행 중인 상태'에서 멈춰 섭니다. 바로 그 확정된 지점에 시드 기반으로 정해진 카오스 이벤트를 꽂아 넣는 방식입니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="sdd-svg" viewBox="0 0 860 370" role="img" aria-label="재현이 불가능한 무작위 타이밍 카오스와, 응답 보류 체크포인트에서 장애를 주입하고 불변식을 단언하는 결정적 카오스를 비교한 타임라인 도식" style="width:100%;min-width:660px;height:auto;display:block;">
  <rect x="4" y="4" width="852" height="362" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <rect x="24" y="24" width="812" height="106" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="44" y="54" fill="var(--svg-red)" font-size="14.5" font-weight="700">무작위 타이밍 카오스 (Random Sleep)</text>
  <line x1="44" y1="84" x2="540" y2="84" stroke="var(--text-muted-color, #8c959f)" stroke-width="2"/>
  <circle cx="130" cy="84" r="6" fill="var(--svg-red)"/>
  <text x="130" y="110" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">실행 1: 응답 전 kill</text>
  <circle cx="390" cy="84" r="6" fill="var(--svg-amber)"/>
  <text x="390" y="110" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">실행 2: 응답 후 kill</text>
  <rect x="570" y="52" width="244" height="56" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-red)" stroke-width="1.2" stroke-dasharray="5 4"/>
  <text x="692" y="77" text-anchor="middle" fill="var(--svg-red)" font-size="13" font-weight="700">재현 불가 · 거짓 통과</text>
  <text x="692" y="96" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">수정 성공과 타이밍 회피를 구분 못 함</text>
  <rect x="24" y="148" width="812" height="196" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--link-color, #0056b2)" stroke-width="1.4"/>
  <text x="44" y="178" fill="var(--link-color, #0056b2)" font-size="15" font-weight="700">설계 가설: Hold &amp; Release 체크포인트 기반 결정적 카오스</text>
  <rect x="44" y="204" width="174" height="84" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="131" y="232" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">1. 경계 포착 (HELD)</text>
  <text x="131" y="254" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">요청 A 응답을 보류해</text>
  <text x="131" y="272" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">인플라이트 상태로 고정</text>
  <line x1="218" y1="246" x2="246" y2="246" stroke="var(--link-color, #0056b2)" stroke-width="1.8"/>
  <rect x="246" y="204" width="190" height="84" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="341" y="232" text-anchor="middle" fill="var(--svg-amber)" font-size="13.5" font-weight="700">2. 시드 기반 장애 주입</text>
  <text x="341" y="254" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">am kill / Jetsam 재기동</text>
  <text x="341" y="272" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">동시 401 · 오프라인 전환</text>
  <line x1="436" y1="246" x2="464" y2="246" stroke="var(--link-color, #0056b2)" stroke-width="1.8"/>
  <rect x="464" y="204" width="156" height="84" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.2"/>
  <text x="542" y="232" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="13.5" font-weight="700">3. 해제 · 재연결</text>
  <text x="542" y="254" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">보류 응답 전달 또는</text>
  <text x="542" y="272" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">로컬 큐 재동기화</text>
  <line x1="620" y1="246" x2="648" y2="246" stroke="var(--svg-green)" stroke-width="1.8"/>
  <rect x="648" y="204" width="168" height="84" rx="8" fill="var(--card-bg, #ffffff)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="732" y="232" text-anchor="middle" fill="var(--svg-green)" font-size="13.5" font-weight="700">4. 불변식 단언</text>
  <text x="732" y="254" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">복원 키 유지 · 오염 0건</text>
  <text x="732" y="272" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">중복 결제/전송 0건</text>
  <text x="44" y="322" fill="var(--text-muted-color, #656d76)" font-size="12.5">동일 시드와 체크포인트 ID만 남기면 실패 시점을 매번 똑같이 다시 실행해 수정 여부를 판별합니다.</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">응답을 보류해 상태를 멈춰 세운 뒤 장애를 주입하면, 경합 조건과 프로세스 종료를 매번 같은 순서로 재현합니다.</figcaption>
</figure>

이 구조로 바꾸면 까다로웠던 카오스 시나리오들도 모두 똑같은 **불변식(invariant) 단언** 문제가 됩니다.

- **프로세스 회수와 복원**: 결제나 폼 작성 요청을 `HELD`로 붙잡아 둔 채 프로세스를 죽이고 다시 띄웁니다. 스펙에 적어 둔 복원 키가 살아 있는지, 재시도할 때 같은 멱등성 키(idempotency key)로 나가 중복 쓰기가 막히는지만 보면 됩니다.
- **401 동시 갱신 경합**: 병렬 요청 세 개를 모두 붙잡아 뒀다가 동시에 `401`로 풀어 버립니다. 토큰 갱신 호출이 정확히 한 번(single-flight)만 나가는지가 합격 기준입니다.
- **지연 응답과 세션 격리**: 이전 계정의 요청 A를 보류한 사이에 로그아웃을 끝내고, 그제야 A의 `200` 응답을 흘려보냅니다. 이전 사용자 데이터가 화면이나 로컬 저장소에 한 줄이라도 적히면 실패죠.

---

## 4. 파편화 UI 매트릭스는 스크린샷 찍기 전에 토큰과 트리로 거른다

상태와 네트워크 불변식이 다 맞았다고 해도 마지막에는 화면 파편화가 남습니다. AI가 짠 UI 코드는 기본 설정(`Compact` 폰, `1.0x` 글꼴, 라이트 모드) 스크린샷 한 장만 보면 꽤 멀쩡해 보이거든요. 그런데 시스템 글꼴을 `200%`로 키우거나 키보드를 올리고 폴더블·태블릿·RTL·스크린리더 포커스까지 돌리기 시작하면 텍스트가 잘리고 버튼이 키보드 뒤로 숨어버립니다.

그렇다고 `{Compact, Foldable, Tablet} × {1.0x, 2.0x 글꼴} × {Light, Dark} × {LTR, RTL} × {IME, 접근성}` 전체 곱집합을 매번 캡처해서 VLM에 넘기면 검증 비용이 감당되지 않습니다. 이 문제는 앞단에서부터 단계별로 좁혀야 현실적인 비용 안에 들어옵니다.

### 시뮬레이터를 띄우기 전에 임의 수치부터 막기

가장 값싼 UI 검수는 시뮬레이터를 부팅하기 전에 끝납니다. 에이전트가 임의의 `dp`/`pt` 여백이나 하드코딩된 색상값, 검증되지 않은 자체 컴포넌트를 제멋대로 만들지 못하게 막는 일입니다.

Figma Code Connect나 디자인 시스템 MCP로 시맨틱 토큰과 공용 컴포넌트(Compose ↔ SwiftUI)를 1:1로 묶어 두고, 매핑 바깥의 원시 수치나 스타일이 PR에 들어오면 정적 린트 단계에서 바로 거절합니다. 토큰과 검증된 공용 컴포넌트를 강제해 두면 다크 모드 색상 누락이나 기본 터치 영역 위반의 상당수는 코드 생성 단계에서 걸러지죠.

### 네 가지 스트레스 코너와 레이아웃 트리를 VLM 앞에 두기

정적 토큰 검사를 통과해 런타임으로 넘어왔더라도, PR마다 수십 개 곱집합을 전부 띄울 필요는 없습니다. 실제 레이아웃 붕괴가 자주 몰리는 **네 가지 스트레스 코너**만 먼저 `apksim`과 `simctl`로 병렬 실행하고, 전체 조합은 야간 배치로 넘기는 편이 현실적입니다.

- **기준 화면**: `Compact` · `1.0x` 글꼴 · Light · LTR
- **확대·가림 스트레스**: `Compact` · `2.0x` 글꼴 · Dark · **IME 키보드 열림**
- **적응형·방향 전환**: `Tablet` 또는 `Foldable 펼침` · `1.0x` 글꼴 · **RTL**
- **보조기술 순회**: `Compact` · `2.0x` 글꼴 · TalkBack / VoiceOver 포커스 이동

이 네 코너에서도 화면 캡처보다 **레이아웃·접근성 트리 판정**이 먼저 와야 합니다. 텍스트 잘림(`hasVisualOverflow` / truncation 플래그), 최소 터치 영역(`48dp` / `44pt`), 포커스된 입력창이 키보드에 가려지는지, 접근성 라벨이 비었는지는 이미지 모델이 눈대중으로 맞힐 문제가 아니잖아요. 트리의 좌표와 속성만 읽으면 별도 모델 호출 없이 바로 판정이 나옵니다. VLM 시각 크리틱은 트리 계산만으로 잡기 어려운 시각적 위계나 어색한 줄바꿈을 볼 때만 마지막에 부르면 됩니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="sdd-svg" viewBox="0 0 860 320" role="img" aria-label="디자인 토큰 정적 차단, 4-Corner 스트레스 조합 압축, 레이아웃 및 접근성 트리 단언을 거쳐 마지막 예외만 VLM 시각 크리틱으로 넘기는 4단계 깔때기 도식" style="width:100%;min-width:660px;height:auto;display:block;">
  <rect x="4" y="4" width="852" height="312" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <rect x="24" y="34" width="190" height="252" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--link-color, #0056b2)" stroke-width="1.4"/>
  <text x="119" y="66" text-anchor="middle" fill="var(--link-color, #0056b2)" font-size="14" font-weight="700">1. 정적 토큰 바인딩</text>
  <text x="119" y="98" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">Figma Code Connect</text>
  <text x="119" y="120" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">공용 컴포넌트 1:1 매핑</text>
  <text x="119" y="156" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">임의 dp/pt · 하드코딩</text>
  <text x="119" y="176" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">스타일 컴파일 전 차단</text>
  <rect x="52" y="236" width="134" height="30" rx="6" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)"/>
  <text x="119" y="256" text-anchor="middle" fill="var(--svg-green)" font-size="12" font-weight="700">시뮬레이터 실행 전</text>
  <line x1="214" y1="160" x2="236" y2="160" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.8"/>
  <rect x="236" y="54" width="190" height="212" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.3"/>
  <text x="331" y="84" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="14" font-weight="700">2. 스트레스 코너 압축</text>
  <text x="331" y="114" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">· Compact 1.0x 기준</text>
  <text x="331" y="136" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">· 2.0x + Dark + IME</text>
  <text x="331" y="158" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">· Tablet/Fold + RTL</text>
  <text x="331" y="180" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">· TalkBack / VoiceOver</text>
  <text x="331" y="232" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">apksim + simctl 병렬</text>
  <line x1="426" y1="160" x2="448" y2="160" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.8"/>
  <rect x="448" y="74" width="190" height="172" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="543" y="104" text-anchor="middle" fill="var(--svg-green)" font-size="14" font-weight="700">3. 레이아웃 · A11y 트리</text>
  <text x="543" y="134" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">터치 타깃 48dp / 44pt</text>
  <text x="543" y="156" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">텍스트 잘림 · IME 겹침</text>
  <text x="543" y="178" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">포커스 누락 수학적 단언</text>
  <text x="543" y="220" text-anchor="middle" fill="var(--svg-green)" font-size="12" font-weight="700">추가 토큰 0 · 결정적 판정</text>
  <line x1="638" y1="160" x2="660" y2="160" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <rect x="660" y="98" width="176" height="124" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="748" y="128" text-anchor="middle" fill="var(--svg-amber)" font-size="14" font-weight="700">4. 선택적 시각 크리틱</text>
  <text x="748" y="156" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">트리가 표현 못 하는</text>
  <text x="748" y="176" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12">위계 · 심미성만 VLM 검수</text>
  <text x="748" y="204" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">최소 범위 호출</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">모든 화면 조합을 VLM에 넘기지 않고, 앞의 세 단계에서 결정적 규칙과 트리 계산으로 먼저 걸러내는 깔때기 구조.</figcaption>
</figure>

---

## 5. 세 가지 검증을 하나의 SDD Lint 계층으로 묶기

크로스-OS 패리티, 라이프사이클 카오스, 파편화 UI 매트릭스를 각각 별도 하네스로 만들면 스키마도 세 벌, 실행기도 세 벌, 리포트도 세 벌이 됩니다. 도구를 유지보수하다가 본업을 놓치기 딱 좋죠.

가만히 뜯어보면 세 문제는 똑같은 기반을 공유합니다. 앱 안쪽의 프로브, 바깥의 기기 오케스트레이터(`apksim` + `simctl`), 그리고 이 둘이 내놓은 증거를 스펙과 대조하는 단일 판정기(**SDD Lint**)입니다. 이 판정기를 실행 비용과 결정성 순서에 따라 세 계층으로 쌓으면 세 가지 검증이 하나의 파이프라인 안에 들어옵니다.

### ① Tier 0: 코드를 쓰기 전에 스펙 빈칸부터 막는다

가장 먼저 돌릴 단계는 코드가 아니라 스펙 문서 자체를 점검하는 일입니다. 비동기 요청이나 인증이 얽힌 기능인데 동시성 정책(`concurrency_policy`), 복원 대상 키(`restorable_keys`), 멱등성 기준, 양 OS 공통 관측 이벤트, 디자인 토큰 바인딩 중 필수 항목이 비어 있으면 에이전트가 코드를 쓰기 전에 바로 멈춰 세웁니다.

### ② Tier 1: 컴파일러와 정적 규칙으로 시뮬레이터 부팅 전에 거른다

스펙이 채워졌으면 가상 기기를 띄우기 전에 정적 분석과 컴파일 단계에서 잡을 수 있는 것부터 털어냅니다. 하드코딩된 `dp`/`pt`·색상값, Swift 6의 `-strict-concurrency=complete` 격리 위반, 장기 스트림 클로저의 약한 참조 누락은 시뮬레이터까지 갈 이유가 없거든요. 스펙에 적어 둔 복원 키와 애널리틱스 이벤트 상수가 양쪽 코드에 실제로 선언되어 있는지도 이 단계에서 바로 대조합니다.

### ③ Tier 2: 런타임에서는 트리와 트레이스를 먼저 단언한다

앞의 두 단계를 통과한 코드만 `apksim`과 `simctl`에 올리는 구상입니다. 앱 내부 프로브(Android의 `inapp-mcp`와 이에 대응하는 iOS 로컬 엔드포인트)로 같은 모킹과 체크포인트 카오스를 주입해 2-Pass 트레이스 대조와 4-Corner 트리 단언을 돌리고, 어긋난 지점은 위반한 스펙 항목과 묶어 에이전트에게 수정 피드백으로 돌려주게 됩니다.

<figure class="diagram-figure">
<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">
<svg xmlns="http://www.w3.org/2000/svg" class="sdd-svg" viewBox="0 0 860 404" role="img" aria-label="Tier 0 스펙 계약 린트, Tier 1 정적 의미론 및 토큰 린트, Tier 2 런타임 트리와 트레이스 단언, 최상단 선택적 AI 크리틱으로 이어지는 3-Tier SDD Lint 통합 계층도" style="width:100%;min-width:660px;height:auto;display:block;">
  <rect x="4" y="4" width="852" height="396" rx="14" fill="var(--card-bg, #ffffff)" stroke="var(--btn-border-color, #d0d7de)" stroke-width="1.5"/>
  <line x1="54" y1="354" x2="54" y2="46" stroke="var(--text-muted-color, #8c959f)" stroke-width="1.6"/>
  <polygon points="54,36 48,50 60,50" fill="var(--text-muted-color, #8c959f)"/>
  <text x="54" y="378" text-anchor="middle" fill="var(--svg-green)" font-size="11.5" font-weight="700">저비용 · 정적</text>
  <text x="54" y="26" text-anchor="middle" fill="var(--svg-amber)" font-size="11.5" font-weight="700">고비용 · 최소</text>
  <rect x="280" y="28" width="388" height="58" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="474" y="53" text-anchor="middle" fill="var(--svg-amber)" font-size="14" font-weight="700">선택적 AI 크리틱 (VLM / 의미 해석)</text>
  <text x="474" y="73" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="12">트리·트레이스로 판정 불가한 시각 위계 검수와 수정 루프에만 투입</text>
  <rect x="182" y="104" width="584" height="82" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--link-color, #0056b2)" stroke-width="1.4"/>
  <text x="474" y="131" text-anchor="middle" fill="var(--link-color, #0056b2)" font-size="14.5" font-weight="700">Tier 2 · 런타임 결정적 단언 (apksim + simctl + 앱 내부 프로브)</text>
  <text x="474" y="154" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">[패리티] 2-Pass 트레이스 대조  ·  [카오스] HELD 경계 불변식  ·  [UI] 4-Corner 트리 단언</text>
  <text x="474" y="174" text-anchor="middle" fill="var(--text-muted-color, #656d76)" font-size="11.5">실패 시 위반 스텝과 스펙 항목을 묶어 구조화된 수정 피드백으로 반환</text>
  <rect x="148" y="204" width="652" height="76" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="474" y="231" text-anchor="middle" fill="var(--svg-green)" font-size="14.5" font-weight="700">Tier 1 · 정적 의미론 · 토큰 린트 (컴파일러 · AST 정적 검사)</text>
  <text x="474" y="255" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">[패리티] Swift 6 동시성 · 이벤트 상수 대조  ·  [카오스] 복원 키·멱등키 검사  ·  [UI] 임의 dp/pt 차단</text>
  <rect x="116" y="298" width="716" height="72" rx="10" fill="var(--tb-odd-bg, #f6f8fa)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="474" y="325" text-anchor="middle" fill="var(--heading-color, #1f2328)" font-size="15" font-weight="700">Tier 0 · 스펙 계약 린트 (코드 작성 전 문서 검사)</text>
  <text x="474" y="349" text-anchor="middle" fill="var(--text-color, #2f353d)" font-size="12.5">동시성·수명주기 의미론 슬롯 · 복원 키와 멱등성 불변식 · 관측 이벤트 스키마 · 디자인 토큰 바인딩 선언 확인</text>
</svg>
</div>
<figcaption class="text-center pt-2 pb-2">세 가지 검증 팩을 실행 비용과 결정성 순서로 배치한 3-Tier SDD Lint 구조. 아래 계층에서 걸러질수록 런타임과 AI 호출 비용이 줄어듭니다.</figcaption>
</figure>

스펙 문서 한 곳에서 이 세 가지 계약을 함께 선언한다고 치면 대략 아래와 같은 모양이 됩니다.

```yaml
feature: order_checkout
semantics:
  concurrency_policy: ignore_stale_session
  lifecycle_scope: screen_retained
  observability_events: [checkout_started, payment_failed, order_completed]
chaos_invariants:
  restorable_keys: [draft_order_id, selected_coupon_id]
  idempotency_key: client_checkout_token
  max_token_refresh_per_burst: 1
ui_contract:
  design_pack: figma://checkout-v4
  allow_raw_dimensions: false
  matrix_corners: [baseline_1x, compact_2x_dark_ime, tablet_rtl, a11y_traversal]
```

*(세 검증 축의 필수 슬롯을 한 스펙 블록으로 묶은 설계 예시입니다.)*

이렇게 스펙과 Tier 0~2 판정기가 먼저 서 있으면, 한쪽 OS의 머지 PR을 반대편 OS로 이식하는 에이전트 하네스도 훨씬 단순해집니다. 복잡한 멀티 에이전트 프롬프트를 겹겹이 쌓지 않아도, 반대편 PR 초안을 만든 뒤 SDD Lint가 내놓는 실패 피드백이 `0`건에 수렴할 때까지 고치게 만들면 되니까요.

---

## 6. 이 가설에서 아직 약한 지점과 다음 실험

여기까지 적어 놓고 보면 구조는 꽤 반듯해 보이는데요, 스스로 다시 읽어 봐도 아직 약한 고리가 하나 남아 있습니다.

스펙에 동시성 정책, 복원 키, 멱등성 조건, 관측 이벤트까지 빈틈없이 적으라고 요구할수록, 자칫하면 **"코드를 줄이려고 SDD를 도입했는데 스펙 문서를 또 하나의 무거운 코드처럼 짜고 있는 것 아닌가?"**라는 역설에 빠지기 쉽습니다. 처음부터 욕심을 부려 린트 규칙을 수십 개씩 넣어 두면 경고만 쏟아지다 결국 아무도 안 돌리는 도구가 될 가능성이 높고요.

솔직히 이 구조를 구상하면서도 마음 한구석이 계속 걸리긴 합니다. 저는 원래 문서 양식 채우는 일보다 코드에서 직접 경합 조건이나 복원 예외를 잡아내는 쪽을 훨씬 좋아하는 개발자거든요. 에이전트 재작업을 줄이자고 시작한 일인데, 자칫 제가 제일 답답해하던 '코드는 안 짜고 스펙 양식만 온종일 메우는 개발'을 제 손으로 만들고 있는 건 아닌지 아직은 확신이 없습니다. 어디까지를 필수 슬롯으로 강제하고 어디부터는 그냥 테스트 코드로 남겨 둘지는 직접 부딪혀 봐야 선이 그어질 것 같네요...

거창하게 세 축을 한꺼번에 다 만들 생각은 없고, 당장 손에 있는 도구 위에서 작은 순서로 확인해 보려 합니다.

- 프로토타이핑 중인 스펙 검증기(`mobile-spec-lint`)에 욕심내지 않고 동시성·복원 키·토큰 바인딩 중 실제 결함과 직결되는 최소 슬롯만 넣어 Tier 0 규칙부터 돌려 보기
- Android [`inapp-mcp`](https://github.com/kez-lab/inapp-mcp)의 Hold & Release 모킹 위에 프로세스 종료와 `401` 동시 만료 시나리오 하나를 고정해 결정적 카오스 판정이 흔들림 없이 도는지 먼저 확인하기
- 동일한 로컬 HTTP 액션과 트레이스 스키마를 iOS `NWListener` + `URLProtocol`로 작게 옮겨, `apksim`과 `simctl` 양쪽에서 뽑은 행동 트레이스 비교가 실제로 얼마나 깔끔하게 떨어지는지 실험해 보기

모바일에서 SDD나 에이전트 기반 검증 루프를 비슷하게 고민하고 계신 분이 있다면 언제든 댓글 환영합니다, 긴 글 읽어주셔서 감사합니다.

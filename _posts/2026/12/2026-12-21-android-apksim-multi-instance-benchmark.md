---
layout: post
title: "[Android] apksim으로 멀티 에이전트 병렬 UI 테스트 돌려보기: Android Emulator와 속도·메모리 비교"
description: "Android CLI의 실험 기능 apksim(내부명 droidsim)으로 Compose 앱 ShopEasy의 8개 UI 플로우를 4대 병렬 실행하고, Android Emulator와 속도·메모리·용량 차이를 직접 측정한 기록입니다."
date: 2026-12-21T22:55:00+09:00
categories:
  - Android
related_posts:
  - /posts/android-cli-agent-workflow/
tags:
  - Android
  - Android CLI
  - apksim
  - droidsim
  - Emulator
  - AI Agent
  - Testing
---

요즘 AI 코딩 에이전트를 여러 개 띄워두고 작업을 나누는 일이 잦아졌습니다. 한쪽에서는 화면 UI를 고치고, 다른 한쪽에서는 장바구니 로직을 손보는 식으로 병렬 작업을 돌리는 것이죠. 코드 수정이나 JVM 단위 테스트까지는 꽤 쾌적합니다.

문제는 앱을 실제로 띄워서 UI를 확인하려는 순간부터 생깁니다.

Android 에뮬레이터는 한 대만 켜도 무겁습니다. 제 맥북(Apple M4 Pro, 48GB)에 만들어둔 `medium_phone` AVD(API 36, ARM64)를 콜드 부팅해 앱을 띄워보니 `qemu-system-aarch64` 프로세스 하나가 메모리를 `5.23 GB`까지 먹더군요. 디스크 공간도 AVD 폴더(`4.5 GB`)와 시스템 이미지(`2.2 GB`)를 합쳐 `6.7 GB`를 차지합니다. 조금 오래 쓴 `Pixel_9` AVD는 어느새 `33 GB`까지 불어나 있었습니다.

에이전트는 넷인데 에뮬레이터는 하나만 띄워두니, 결국 빌드와 UI 검증 단계에서 전부 한 줄로 서서 기다리게 됩니다. 에뮬레이터를 서너 대 동시에 켜면 맥북 팬이 돌고 메모리 압박이 심해져서 작업 리듬이 뚝 끊기죠.

지난 5월에 [Android CLI 소개 글](/posts/android-cli-agent-workflow/)을 썼을 때만 해도 디바이스 실행은 여전히 기존 에뮬레이터를 쓰는 구조였습니다. 그런데 최근 Android CLI 업데이트 안에 **`apksim`**(내부 이름 `droidsim`)이라는 경량 안드로이드 시뮬레이터가 실험 기능으로 들어왔습니다. 아직 기본값이 꺼져 있어서 환경변수(`ANDROID_CLI_APKSIM=1`)로 직접 켜야 쓸 수 있는 숨겨진 기능입니다.

직접 맥북에 올려서 기존 Android 에뮬레이터와 같은 앱, 같은 8개 UI 플로우를 돌려봤습니다. 특히 여러 인스턴스를 동시에 띄웠을 때 얼마나 빨라지고 메모리는 얼마나 덜 쓰는지 궁금했습니다.

## 같은 앱, 같은 8개 UI 플로우로 비교해보니

테스트 대상은 이전에 Jetpack Compose, Hilt, Room, Coil로 만들어둔 쇼핑 샘플 앱 `ShopEasy`(`app-dev-debug.apk`)입니다. 홈 상품 목록, 상품 상세, 리뷰 스크롤, 장바구니 담기, 결제 화면 진입까지 실제 화면 전환과 Room DB 쓰기가 포함된 8개 UI 플로우를 준비했습니다.

비교 조건은 최대한 맞췄습니다.

- 기기: Apple M4 Pro (48GB RAM), macOS 15.7.4
- 화면 해상도: 둘 다 `1080x2400 @420dpi` (`medium_phone` AVD와 `apksim` 기본 `phone` 프로필)
- 테스트 격리: 매 플로우마다 앱 데이터를 초기화(`pm clear` / `--fresh`)하고 새로 진입

아래 영상은 `Android Emulator ×1`, 8개 플로우를 4개 인스턴스에 2개씩 나눈 `apksim ×4 (샤딩)`, 그리고 4개 인스턴스가 각자 8개 플로우를 전부 돌리는 `apksim ×4 (총 32개 플로우)`를 4배속으로 나란히 붙여본 기록입니다.

<figure class="diagram-figure">
  <video class="embed-video file" controls autoplay loop muted playsinline poster="{{ '/assets/img/apksim-benchmark/apksim-vs-emulator-poster.webp' | relative_url }}">
    <source src="{{ '/assets/img/apksim-benchmark/apksim-vs-emulator.mp4' | relative_url }}" type="video/mp4">
    브라우저가 video 태그를 지원하지 않습니다. <a href="{{ '/assets/img/apksim-benchmark/apksim-vs-emulator.mp4' | relative_url }}">비교 영상(MP4)</a>을 직접 열어 확인해주세요.
  </video>
  <figcaption class="text-center pt-2 pb-2">Apple M4 Pro에서 측정한 ShopEasy 8개 UI 플로우 비교(4배속). Android Emulator 1대가 첫 번째 플로우를 채 끝내기 전에 apksim 4대 샤딩은 8개 플로우를 모두 마칩니다.</figcaption>
</figure>

영상만 봐도 속도 차이가 바로 보입니다. 실제 측정 수치를 표로 묶어보면 메모리와 용량 차이까지 한눈에 들어옵니다.

| 시나리오 | 실행 플로우 수 | 총 소요 시간 | 피크 메모리 (RSS 합산) | 비고 |
| --- | --- | --- | --- | --- |
| Android Emulator ×1 (콜드 부팅) | 8개 (순차) | `70.18초` | `5,353 MB` (`5.23 GB`) | 부팅 `11.94초` + 설치 `0.66초` + 플로우 `57.58초` |
| `apksim ×1` (순차) | 8개 (순차) | `68.58초` | `484 MB` | 매 플로우 `--fresh` 새 프로세스, 평균 준비 `0.84초` |
| `apksim ×4` (샤딩: 2개씩 분산) | 8개 (병렬) | `19.83초` | `1,855 MB` (`1.81 GB`) | 에뮬레이터 1대 대비 `3.54배` 단축 |
| `apksim ×4` (풀로드: 각 8개) | 32개 (병렬) | `55.43초` | `1,683 MB` (`1.64 GB`) | 4배 물량을 돌리고도 에뮬레이터 1대보다 `14.75초` 빠름 |

여기서 숫자를 조금 뜯어볼 필요가 있습니다.

단일 인스턴스로 8개 플로우를 순차 실행한 `apksim ×1`(`68.58초`)만 보면 에뮬레이터의 순수 플로우 구간(`57.58초`)과 큰 차이가 안 나 보입니다. 테스트 시나리오 안에 가짜 네트워크 지연과 화면 전환 대기 시간이 고정으로 들어가 있고, 순차 구간에서는 매 스텝마다 CLI로 PNG 스크린샷을 찍는 오버헤드가 붙었기 때문입니다.

진짜 차이는 **인스턴스를 여러 개 띄우는 순간**에 벌어집니다.

8개 플로우를 4개 인스턴스에 2개씩 쪼개 넣은 `apksim ×4` 샤딩은 **19.83초** 만에 끝났습니다. 왼쪽 에뮬레이터가 콜드 부팅(`11.94초`)을 마치고 첫 번째 상품 상세 화면을 간신히 보고 있을 때, 오른쪽 `apksim` 4대는 장바구니와 결제 화면까지 전부 확인하고 이미 종료된 셈이죠.

직접 돌려보고 놀랐던 건 4개 인스턴스가 각자 8개 플로우를 전부 도는 풀로드 테스트(총 32개 플로우)였습니다. 4대가 동시에 돌았는데도 각 인스턴스의 완료 시간은 `55.18초 ~ 55.22초`로 거의 흔들림이 없었습니다. CPU나 메모리 경합으로 느려지는 기색이 전혀 없었고, 에뮬레이터 1대가 8개 플로우를 끝내는 시간(`70.18초`)보다 4배 많은 32개 플로우를 `14.75초`나 먼저 끝냈습니다.

메모리 차이는 더 크게 벌어집니다. 에뮬레이터 1대가 `5.23 GB`를 쓰는 동안, `apksim`은 4대를 동시에 띄워도 합산 `1.64 GB ~ 1.81 GB` 선에서 머뭅니다. 에뮬레이터 1대 올릴 메모리로 `apksim` 4대를 띄우고도 `3 GB` 이상 남는 계산입니다. 디스크 사용량도 최초 실행 시 내려받는 `apksim` 팩이 압축 해제 기준 `594 MB`(다운로드 `277.5 MB`)뿐입니다. `medium_phone` AVD와 시스템 이미지(`6.7 GB`)와 비교하면 1/11 수준이죠. 커뮤니티에서 흔히 나오는 "3~4배 빠르고 10배 이상 가볍다"는 이야기가 실제 Compose 앱에서도 그대로 들어맞았습니다.

## 왜 이렇게 가볍고 빠를까?

같은 APK를 돌리는데 메모리 사용량이 10배 넘게 차이 나는 이유가 궁금해서, 내려받은 `apksim` 디렉터리와 실행 로그를 직접 열어봤습니다.

기존 Android 에뮬레이터는 QEMU 기반 가상 머신입니다. 스마트폰 하드웨어와 ARM64 Linux 커널, 시스템 데몬, 런처, 시스템 UI까지 안드로이드 OS 전체를 가상으로 통째로 부팅합니다. 앱 하나를 확인하려고 가상의 스마트폰 한 대를 매번 켜는 구조인 것이죠.

반면 `apksim`은 iOS 시뮬레이터에 가까운 방식을 택했습니다. 실제 `apksim` 실행 로그를 보면 내부 동작이 그대로 드러납니다.

```text
droidsim 0.1.0-bazel (framework android-17.0.0_r1, Android 17 API 37)
DROIDSIM-GPU renderer=gpu probe_ms=36 ... ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro) | OpenGL ES 3.0
DROIDSIM-RUN bound pkg=io.github.kez.shopease.dev ... bind_ms=904 total_ms=1653
DROIDSIM-GPU first frame 1080x2400 (readback 7.30 ms)
```

가상 머신과 게스트 OS를 걷어내고, 호스트 macOS 프로세스 위에서 ART(Android Runtime)와 AOSP Android 17(API 37) 프레임워크를 직접 띄웁니다. 홈 화면도 없고 시스템 UI도 없습니다. 앱 하나당 네이티브 프로세스 하나로 실행되고, 시스템 서비스는 인프로세스 구현으로 가볍게 처리합니다. 그래픽 렌더링도 소프트웨어 에뮬레이션으로 돌리는 대신, ANGLE Metal 백엔드를 써서 Apple Silicon GPU에 바로 그립니다.

덕분에 `ShopEasy` 같은 Compose + Hilt + Room 앱도 프로세스 소켓이 준비되는 데 `0.8초 ~ 1.2초`, 첫 프레임이 화면에 그려지기까지 `2초` 안쪽으로 끝납니다. Chromium WebView APK(`webview.apk`)도 팩 안에 함께 들어있어서 기본적인 WebView 화면도 별도 세팅 없이 뜹니다.

## 맥에서 직접 써보기

현재 `apksim`은 Apple Silicon 맥(`darwin_arm64`)과 Linux(`linux_x86_64`)에서 동작합니다. 아직 공식 문서는 따로 없고, Android CLI 최신 버전에 숨겨진 실험 기능으로 포함되어 있습니다.

### 설치와 활성화

Homebrew로 Android CLI를 설치하거나, 이미 설치되어 있다면 `android update`로 최신 버전(테스트 기준 `1.1.17205650`)으로 올립니다.

```bash
brew tap android/tap && brew install android-cli
android update
```

`apksim`은 기본값이 꺼져 있으므로 환경변수를 켜야 서브커맨드가 열립니다.

```bash
export ANDROID_CLI_APKSIM=1
```

이제 APK 경로만 넘기면 바로 실행됩니다. 첫 실행 시 약 `277.5 MB` 크기의 `apksim` 팩을 자동으로 내려받아 `~/.android/cli/packs/` 아래에 압축을 풉니다(압축 해제 후 약 `594 MB`).

```bash
android apksim -- app/build/outputs/apk/dev/debug/app-dev-debug.apk
```

공식 문서가 아직 없는 상태라 개발자 커뮤니티에서 내부 구조를 분석해 올린 비공식 정리 글이나 내장 도움말이 사실상 레퍼런스 역할을 하고 있습니다. 지원하는 전체 옵션과 서브커맨드는 터미널에서 바로 확인하면 됩니다.

```bash
ANDROID_CLI_APKSIM=1 android apksim -- help
```

### 멀티 에이전트와 CI에서 손이 자주 가는 옵션

벤치마크 스크립트를 짜면서 실제로 가장 자주 썼던 옵션은 네 가지였습니다.

**인스턴스 격리와 헤드리스 실행 (`--instance`, `--fresh`, `--headless`)**

멀티 에이전트 환경에서 가장 중요한 플래그입니다. `--instance`로 이름을 다르게 주면 `~/.apksim/run/<이름>` 아래에 앱 데이터와 제어 소켓이 완전히 분리됩니다. 화면 창이 필요 없는 CI나 백그라운드 검증이라면 `--headless`를 붙입니다.

```bash
# 에이전트 1과 에이전트 2가 각자 독립 샌드박스에서 동시 실행
ANDROID_CLI_APKSIM=1 android apksim -- app-debug.apk --instance agent_1 --fresh --headless &
ANDROID_CLI_APKSIM=1 android apksim -- app-debug.apk --instance agent_2 --fresh --headless &
```

**폼팩터 전환 (`--profile`)**

에뮬레이터처럼 AVD를 새로 만들고 이미지를 내려받을 필요 없이 플래그 하나로 해상도와 화면 구성을 바꿉니다. 기본값인 `phone` 외에 `phone-small`, `foldable`, `tablet`, `tv`, `wear`, `auto` 프로필이 내장되어 있습니다.

```bash
ANDROID_CLI_APKSIM=1 android apksim -- app-debug.apk --profile foldable
ANDROID_CLI_APKSIM=1 android apksim -- app-debug.apk --profile tablet
```

**입력 제어와 화면 캡처 (`input`, `screenshot`, `ctl`)**

실행 중인 인스턴스에 직접 터치 이벤트를 보내거나 스크린샷, 뷰 트리를 JSON으로 뽑아낼 수 있습니다.

```bash
ANDROID_CLI_APKSIM=1 android apksim -- input agent_1 tap 280 750
ANDROID_CLI_APKSIM=1 android apksim -- screenshot agent_1 ./screen.png
ANDROID_CLI_APKSIM=1 android apksim -- ctl agent_1 dump-views
ANDROID_CLI_APKSIM=1 android apksim -- ctl agent_1 quit
```

**기존 `adb` 도구와 `androidTest` 연동 (`adbd`)**

기존에 쓰던 `adb` 명령어나 계측 테스트(`am instrument`)를 그대로 붙이고 싶을 때는 `adbd` 모드를 켭니다. 실제로 포트 `5584`로 띄워보니 `adb devices` 목록에 `127.0.0.1:5584` 디바이스로 자동 등록되고, `ro.build.version.release`도 `17`로 응답했습니다.

```bash
export ADB_MDNS=0 ADB_MDNS_OPENSCREEN=0
ANDROID_CLI_APKSIM=1 android apksim -- adbd --port 5584 --headless --instance dev5584 &

adb -s 127.0.0.1:5584 install -r app-debug.apk
adb -s 127.0.0.1:5584 shell am instrument -w ...
```

## 에뮬레이터를 완전히 대체할 수 있을까?

당장 기존 Android 에뮬레이터를 지우기는 어렵습니다. `apksim`은 속도와 가벼움을 얻는 대신 의도적으로 덜어낸 부분이 분명하기 때문입니다.

- **Google Play Services 미포함**: 로그인, FCM 푸시, Google Maps, 인앱 결제처럼 Play Services에 의존하는 흐름은 그대로 검증하기 어렵습니다.
- **하드웨어·시스템 기능 제약**: 카메라, 생체 인증, 복잡한 백그라운드 OS 동작, 멀티 프로세스 간 Binder 통신이 얽힌 케이스는 실제 Android OS를 띄우는 에뮬레이터나 실기기가 필요합니다.
- **실험 기능의 변동성**: 현재 `ANDROID_CLI_APKSIM=1`로 켜야 하는 비공식·실험 상태입니다. 공식 문서가 아직 없고, Android CLI 업데이트에 따라 옵션 이름이나 동작이 바뀔 여지가 남아 있습니다.

그렇다고 쓰임새가 좁은 건 아닙니다. 실무에서 에이전트나 개발자가 하루에 수십 번 반복하는 작업의 상당수는 화면 레이아웃 깨짐 확인, 네비게이션 흐름 점검, Compose 상태 전환 검증, 로컬 DB(Room) 기반 UI 스모크 테스트입니다.

이 구간만 떼어놓고 보면 체감이 완전히 다릅니다. 기존에는 에뮬레이터 부팅 시간과 메모리 때문에 에이전트가 코드를 고친 뒤에도 UI 실행 검증을 건너뛰거나 순차로 기다려야 했습니다. `apksim`을 쓰면 에이전트마다 가벼운 샌드박스를 하나씩 붙여줘도 맥북이 버벅이지 않고, 8개 UI 플로우 샤딩도 20초가 채 안 걸립니다.

당분간 제 로컬 워크플로는 역할을 둘로 나눠서 가져가려 합니다. 개발 중 빠른 UI 반복 확인과 멀티 에이전트 병렬 스모크 테스트는 `apksim`에 맡기고, Play Services나 OS 레벨 연동이 걸린 최종 회귀 테스트만 기존 에뮬레이터와 실기기로 넘기는 조합입니다.

---

### 참고 링크

- [Android CLI 공식 개요 (Google)](https://developer.android.com/tools/agents/android-cli)
- [Android CLI 소개 및 설치](https://developer.android.com/cli)
- [Android CLI 다운로드 가이드](https://developer.android.com/tools/agents/android-cli/download)
- [이전 글: Android CLI: 에이전트 시대의 Android 개발 도구](/posts/android-cli-agent-workflow/)

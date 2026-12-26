# pstack for Codex

[![CI](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml)

[Cursor의 공식 pstack](https://github.com/cursor/plugins/tree/main/pstack)을 Codex에서 쓰도록 옮겼습니다. 기본 플러그인에는 공식 0.15.51의 스킬 60개와 플레이북 22개, Codex 전용 스킬 [`$pp`](plugins/pstack-codex/skills/pp/SKILL.md)가 들어 있습니다. PR과 CI 관리용 확장 6개는 필요할 때만 따로 설치합니다.

## 설치

```sh
codex plugin marketplace add HeiTuz/pstack-codex
codex plugin add pstack-codex@heituz-pstack
codex plugin list -m heituz-pstack --json
```

설치한 뒤 새 대화에서 작업 목표와 성공 조건을 적어 주세요.

```text
$poteto-mode 저장 버튼을 두 번 누르면 같은 주문이 두 건 생겨.
로컬에서 먼저 재현하고, 수정한 뒤 같은 조건에서 한 건만 생기는지 확인해 줘.
운영 서비스에는 요청을 보내지 마.
```

| 하고 싶은 일 | 명령 |
| --- | --- |
| 작업에 맞는 절차 선택과 실행 | `$poteto-mode` |
| Poteto Mode로 긴 작업을 맡기고 Persistent 전환 요청 | `$pp` |
| 실행 전에 스킬과 사용법 확인 | `$poteto-help` |
| 코드 동작과 설계 배경 파악 | `$how`, `$why` |
| 설계 대안 비교 | `$architect`, `$arena` |
| 변경 영향과 회귀 확인 | `$blast-radius`, `$interrogate` |
| 긴 작업의 진행 상황 요약 | `$ketchup` |

공식 호출 방식을 따릅니다. `$setup-pstack`만 자연어 요청으로 선택할 수 있습니다. 나머지는 직접 호출하거나 활성화한 Poteto Mode에서 필요한 지침을 읽습니다.

## `$pp`로 긴 작업 맡기기

`$pp`만 보내면 준비됐다고 답하고 다음 요청을 기다립니다. 작업을 붙여 보내면 바로 시작합니다. 같은 이름의 스킬이 있다면 `$pstack-codex:pp`로 지정할 수 있습니다.

```text
$pp 간헐적으로 실패하는 테스트를 찾아서 재현하고 원인을 고쳐 줘.
관련 테스트를 두 번 실행해서 결과를 알려 줘.
```

**Poteto Mode 유지와 Codex의 Persistent 전환은 따로 확인합니다.** 지원 모델에서 첫 턴부터 둘 다 사용하려면 앱 입력창에서 [`/persistent`](https://learn.chatgpt.com/docs/app/slash-commands)를 선택한 뒤 `$pp`와 작업 내용을 입력하세요. 앱이 별도 서버를 사용하는 경우에도 이 방법을 쓸 수 있습니다.

신뢰한 훅은 `$pp`를 보낸 대화를 담당하는 로컬 공유 서버에만 전환을 요청합니다. [전환 도구](plugins/pstack-codex/hooks/scripts/pp-native.py)는 `python3 -I`에서 `websockets.sync.client`를 불러올 수 있어야 합니다. 대화·폴더·실행 중인 턴과 모델 지원 여부를 확인한 뒤 다음 턴의 설정을 바꾸고 다시 읽습니다. 지원되는 경우 현재 턴의 후속 단계에도 요청합니다. 이미 시작한 추론에는 소급 적용할 수 없습니다. 전환할 수 없어도 Poteto 방식으로 작업하며, 전역 설정과 모델은 바꾸지 않습니다.

`disable $pp`만 보내면 해제합니다. 이미 켜져 있던 일반 Poteto Mode나 Persistent는 유지합니다. 훅은 추론 설정을 바꾸기 전에 이전 값과 모델·제공자의 해시를 저장합니다. 해제 시 제공자와 모델이 같고 Persistent가 유지된 경우에만 이전 값으로 복원을 시도합니다. 서버에 연결할 수 없었다면 원래 작업 폴더에서 `disable $pp`를 다시 보내세요. 30일이 지나 기록이 만료됐다면 앱의 추론 수준 선택기를 사용하세요.

## 세션과 권한

- `$poteto-mode` 또는 `$pp`를 메시지 맨 앞에 쓰면 해당 턴에 적용합니다. [훅 코드](plugins/pstack-codex/hooks/scripts)를 확인한 뒤 Codex에서 신뢰를 승인하면 같은 세션과 작업 폴더에서 최대 30일간 유지할 수 있습니다. `disable $poteto-mode`는 두 방식 모두 해제합니다.
- 훅은 세션과 경로를 해시로 바꿔 시각과 이벤트 종류를 기록합니다. 프롬프트 본문은 저장하지 않습니다.
- 별도 에이전트 프로필 없이도 쓸 수 있습니다. `$setup-pstack`으로 프로필을 관리할 때는 기존 TOML을 읽는 Python 3.11 이상이 필요합니다. 플러그인 설치만으로 모델, 개인 지침, 예약 작업을 바꾸지 않습니다.
- 선택 프로필 `pstack-poteto-agent`는 구현과 검증을 맡고 `pstack-comment-sicko`는 주석 변경을 제안합니다. 두 역할은 기본적으로 부모의 모델과 추론 수준을 따릅니다.
- [Codex CLI 0.178.0은 부모 세션의 파일 권한을 유지합니다.](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/core/src/agent/role_tests.rs#L392-L429) 검토 중 파일 쓰기를 차단하려면 `codex --sandbox read-only --ask-for-approval never`로 부모 세션을 시작한 뒤 검토를 요청하세요.
- [선택 확장](plugins/pstack-extras/skills)이 필요하면 `codex plugin add pstack-extras@heituz-pstack`을 실행합니다.

## 업데이트

일반 사용자는 다음 명령으로 설치본을 갱신하고 새 대화에서 `/hooks`를 확인하세요. 플러그인의 다른 파일만 바뀌어도 훅 승인이 다시 필요할 수 있습니다.

```sh
codex plugin marketplace upgrade heituz-pstack
codex plugin list -m heituz-pstack --json
```

**저장소 관리자의 Mac**에서는 변경 사항이 없는 `main`에서 한 번에 실행할 수 있습니다. GitHub 쓰기 권한과 기본 플러그인만 설치한 Git 마켓플레이스가 필요합니다.

```sh
npm run pstack:update
```

공식 원본을 대조하고, 버전·서식 변경은 테스트와 PR 검사를 거쳐 자동 병합합니다. 스킬 지시 문구가 바뀌면 PR 검사를 마친 뒤 검토를 기다립니다. 실행 파일·권한 변경이나 충돌은 별도 작업 폴더에서 검토합니다. 공식 변경이 없는 날에도 공개 `main`의 검사 결과와 설치본, 스킬, 훅, 등록된 프로필을 확인합니다.

- 공식 변경만 확인하려면 `npm run upstream:check`를 실행하세요.
- 공개된 버전만 반영하려면 `npm run pstack:update -- --mac-only`를 실행하세요.
- 훅을 검토하고 `/hooks`에서 승인한 뒤에는 `npm run pstack:update -- --verify-only`로 설치 상태만 다시 확인할 수 있습니다.

[관리 가이드](UPSTREAM.md#one-command-update)에 자동 반영 범위와 중단 후 재개 방법이 있습니다.

[원작 및 라이선스](plugins/pstack-codex/NOTICE) · [English](README.md)

# pstack for Codex

[![CI](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml)

[Cursor의 공식 pstack](https://github.com/cursor/plugins/tree/main/pstack)을 Codex에서 쓰도록 옮겼습니다. 기본 플러그인에는 공식 0.15.51과 같은 스킬 60개와 플레이북 22개가 들어 있습니다. PR과 CI 관리용 확장 6개는 필요할 때만 따로 설치합니다.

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
| 실행 전에 스킬과 사용법 확인 | `$poteto-help` |
| 코드 동작과 설계 배경 파악 | `$how`, `$why` |
| 설계 대안 비교 | `$architect`, `$arena` |
| 변경 영향과 회귀 확인 | `$blast-radius`, `$interrogate` |
| 긴 작업의 진행 상황 요약 | `$ketchup` |

공식 호출 방식을 따릅니다. `$setup-pstack`만 자연어 요청으로 선택할 수 있습니다. 나머지는 직접 호출하거나 활성화한 Poteto Mode에서 필요한 지침을 읽습니다.

## 세션과 권한

- `$poteto-mode`를 메시지 맨 앞에 쓰면 해당 턴에 적용합니다. [훅 코드](plugins/pstack-codex/hooks/scripts)를 확인한 뒤 Codex에서 신뢰를 승인하면 같은 세션과 작업 폴더에서 최대 30일간 유지할 수 있습니다. 해제할 때는 `disable $poteto-mode`만 입력합니다.
- 훅은 세션과 경로를 해시로 바꿔 시각과 이벤트 종류를 기록합니다. 프롬프트 본문은 저장하지 않습니다.
- 별도 에이전트 프로필 없이도 쓸 수 있습니다. `$setup-pstack`으로 프로필을 관리할 때는 기존 TOML을 읽는 Python 3.11 이상이 필요합니다. 플러그인 설치만으로 모델, 개인 지침, 예약 작업을 바꾸지 않습니다.
- 선택 프로필 `pstack-poteto-agent`는 구현과 검증을 맡고 `pstack-comment-sicko`는 주석 변경을 제안합니다. 두 역할은 기본적으로 부모의 모델과 추론 수준을 따릅니다.
- [Codex CLI 0.178.0은 부모 세션의 파일 권한을 유지합니다.](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/core/src/agent/role_tests.rs#L392-L429) 검토 중 파일 쓰기를 차단하려면 `codex --sandbox read-only --ask-for-approval never`로 부모 세션을 시작한 뒤 검토를 요청하세요.
- [선택 확장](plugins/pstack-extras/skills)이 필요하면 `codex plugin add pstack-extras@heituz-pstack`을 실행합니다.

## 업데이트

**공식 원본을 이 저장소에 반영**하려면 Git으로 복제한 저장소에서 다음 명령을 사용합니다.

```sh
npm run upstream:check
npm run upstream:update
```

첫 명령은 공식 원본과 차이를 보여 줍니다. 두 번째 명령은 별도 브랜치와 작업 폴더에 변경을 준비합니다. 현재 브랜치와 설치본은 그대로 둡니다. 같은 줄을 양쪽에서 고친 경우 새 폴더에서 해결합니다. 파일별 비교와 검증 절차는 [관리 가이드](UPSTREAM.md)에 있습니다.

**이미 배포한 버전을 Mac에 설치**하려면 다음 명령을 사용하고 새 대화를 시작합니다.

```sh
codex plugin marketplace upgrade heituz-pstack
codex plugin remove pstack-codex@heituz-pstack
codex plugin add pstack-codex@heituz-pstack
codex plugin list -m heituz-pstack --json
```

[원작 및 라이선스](plugins/pstack-codex/NOTICE) · [English](README.md)

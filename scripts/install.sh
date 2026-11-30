#!/usr/bin/env bash
# 이 저장소의 스킬을 Claude Code 및/또는 codex의 skills 폴더에 심볼릭 링크로 연결합니다.
# 복사가 아니라 링크라서 git pull 하면 바로 반영됩니다.
#
#   ./scripts/install.sh              전부 설치, 감지된 모든 에이전트에
#   ./scripts/install.sh novel-characters
#   ./scripts/install.sh --claude     Claude Code에만 설치
#   ./scripts/install.sh --codex      codex에만 설치
#   ./scripts/install.sh --uninstall  링크 제거
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILLS_DIR="$REPO/skills"

targets=()
wanted=()
uninstall=0

for arg in "$@"; do
  case "$arg" in
    --claude)    targets+=("$HOME/.claude/skills") ;;
    --codex)     targets+=("$HOME/.codex/skills") ;;
    --uninstall) uninstall=1 ;;
    -h|--help)   sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*)          echo "알 수 없는 옵션 $arg" >&2; exit 1 ;;
    *)           wanted+=("$arg") ;;
  esac
done

# 대상을 지정하지 않으면 설치된 에이전트를 자동 감지
if [ ${#targets[@]} -eq 0 ]; then
  [ -d "$HOME/.claude" ] && targets+=("$HOME/.claude/skills")
  [ -d "$HOME/.codex" ] && targets+=("$HOME/.codex/skills")
fi
if [ ${#targets[@]} -eq 0 ]; then
  echo "~/.claude 나 ~/.codex 를 찾지 못했어요. --claude 또는 --codex 를 지정해 보세요" >&2
  exit 1
fi

# 스킬을 지정하지 않으면 전부 설치
if [ ${#wanted[@]} -eq 0 ]; then
  for d in "$SKILLS_DIR"/*/; do
    [ -f "$d/SKILL.md" ] && wanted+=("$(basename "$d")")
  done
fi

for target in "${targets[@]}"; do
  mkdir -p "$target"
  for name in "${wanted[@]}"; do
    src="$SKILLS_DIR/$name"
    dst="$target/$name"
    if [ ! -f "$src/SKILL.md" ]; then
      echo "✗ $name — 스킬이 아닙니다 (SKILL.md 없음)" >&2
      exit 1
    fi
    if [ "$uninstall" -eq 1 ]; then
      if [ -L "$dst" ]; then rm "$dst"; echo "− $dst"; fi
      continue
    fi
    # 링크만 덮어씀. 사용자가 직접 둔 실제 폴더는 건드리지 않음
    if [ -e "$dst" ] && [ ! -L "$dst" ]; then
      echo "✗ $dst 이(가) 이미 있고 링크가 아니라서 건너뜁니다" >&2
      continue
    fi
    ln -sfn "$src" "$dst"
    echo "✓ $dst → $src"
  done
done

#!/usr/bin/env bash
# Updates the gh-pages branch, which GitHub Pages serves.
#
#   gh-pages.sh publish <dir> <page>   put <page> at <dir>/index.html
#   gh-pages.sh remove <dir>           delete <dir>
#
# <dir> is "." (the released viewer) or "pr-<n>" (a pull request preview).
# Runs in a checkout of this repository with push rights; the branch is
# created on first use. Previews ask search engines not to index them.
set -euo pipefail

action=$1
dir=$2
if [[ "$dir" != "." && ! "$dir" =~ ^pr-[1-9][0-9]*$ ]]; then
  echo "::error::not a gh-pages folder: $dir"
  exit 1
fi
if [[ "$action" == remove && "$dir" == "." ]]; then
  echo "::error::the released viewer is never removed"
  exit 1
fi

work=$(mktemp -d)
if git ls-remote --exit-code --heads origin gh-pages > /dev/null; then
  git fetch --quiet --depth 1 origin gh-pages
  git worktree add --quiet --detach "$work" FETCH_HEAD
elif [[ "$action" == remove ]]; then
  echo "no gh-pages branch, nothing to remove"
  exit 0
else
  git worktree add --quiet --detach "$work"
  git -C "$work" checkout --quiet --orphan gh-pages
  git -C "$work" rm -rfq --ignore-unmatch .
fi
cd "$work"

case "$action" in
  publish)
    mkdir -p "$dir"
    cp "$3" "$dir/index.html"
    if [[ "$dir" != "." ]]; then
      sed -i '0,/<head>/s//<head><meta name="robots" content="noindex">/' "$dir/index.html"
      grep -q 'content="noindex"' "$dir/index.html"
    fi
    ;;
  remove)
    rm -rf "$dir"
    ;;
  *)
    echo "::error::unknown action: $action"
    exit 1
    ;;
esac
touch .nojekyll

git add -A
if git diff --cached --quiet; then
  echo "gh-pages unchanged"
  exit 0
fi
git -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit --quiet -m "${action^} ${dir/#./the released viewer}"
git push --quiet origin HEAD:refs/heads/gh-pages

#!/usr/bin/env bash
# Updates the gh-pages branch, which GitHub Pages serves.
#
#   gh-pages.sh publish <dir> <page>   put <page> at <dir>/index.html
#   gh-pages.sh remove <dir>           delete <dir>
#
# <dir> is "." (the released viewer) or "pr-<n>" (a pull request preview).
# Runs in a checkout of this repository with push rights; the branch is
# created on first use. Previews ask search engines not to index them.
# Several workflows write the branch, so a rejected push is retried on the
# new tip.
set -euo pipefail

action=$1
dir=$2
case "$action" in
  publish) page=$(realpath "$3") ;;
  remove) ;;
  *)
    echo "::error::unknown action: $action"
    exit 1
    ;;
esac
if [[ "$dir" != "." && ! "$dir" =~ ^pr-[1-9][0-9]*$ ]]; then
  echo "::error::not a gh-pages folder: $dir"
  exit 1
fi
if [[ "$action" == remove && "$dir" == "." ]]; then
  echo "::error::the released viewer is never removed"
  exit 1
fi

work=$(mktemp -d)
for attempt in 1 2 3 4 5; do
  rm -rf "$work"
  git worktree prune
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

  if [[ "$action" == publish ]]; then
    mkdir -p "$work/$dir"
    cp "$page" "$work/$dir/index.html"
    if [[ "$dir" != "." ]]; then
      sed -i '0,/<head>/s//<head><meta name="robots" content="noindex">/' "$work/$dir/index.html"
      grep -q 'content="noindex"' "$work/$dir/index.html"
    fi
  else
    rm -rf "${work:?}/$dir"
  fi
  touch "$work/.nojekyll"

  git -C "$work" add -A
  if git -C "$work" diff --cached --quiet; then
    echo "gh-pages unchanged"
    exit 0
  fi
  git -C "$work" -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
    commit --quiet -m "${action^} ${dir/#./the released viewer}"
  if git -C "$work" push --quiet origin HEAD:refs/heads/gh-pages; then
    exit 0
  fi
  echo "gh-pages moved on; retrying ($attempt)"
  sleep $((attempt * 3))
done
echo "::error::could not update gh-pages"
exit 1

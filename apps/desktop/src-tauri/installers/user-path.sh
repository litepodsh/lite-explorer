# Invoked only by installed macOS apps and Linux AppImages. Never run as root.
set -eu
: "${HOME:?}"
bin="$HOME/.local/bin"
link="$bin/lite-explorer"
mkdir -p "$bin"
if [ -L "$link" ]; then
    target=$(readlink "$link")
    if [ "$target" != "$1" ]; then
        # Only repair a missing target we registered ourselves.
        [ "$target" = "${2:-}" ] && [ ! -e "$link" ] || exit 1
        ln -sfn "$1" "$link"
    fi
elif [ -e "$link" ]; then
    exit 1
else
    ln -s "$1" "$link"
fi

case ":${PATH:-}:" in *":$bin:"*) exit 0 ;; esac
entry='case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$PATH:$HOME/.local/bin" ;; esac # Lite Explorer'
append() {
    # Leave managed dotfiles and non-regular files alone.
    if [ -L "$1" ] || { [ -e "$1" ] && [ ! -f "$1" ]; }; then return 1; fi
    if [ ! -e "$1" ] || ! grep -Fqx "$entry" "$1"; then
        printf '\n%s\n' "$entry" >> "$1"
    fi
}
shell=${SHELL:-sh}
case "${shell##*/}" in
    zsh)
        append "${ZDOTDIR:-$HOME}/.zshrc"
        append "${ZDOTDIR:-$HOME}/.zprofile" ;;
    bash)
        append "$HOME/.bashrc"
        for file in .bash_profile .bash_login .profile; do
            if [ -f "$HOME/$file" ]; then append "$HOME/$file"; exit 0; fi
        done
        append "$HOME/.profile" ;;
    fish)
        dir="${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d"
        mkdir -p "$dir"
        entry='contains -- "$HOME/.local/bin" $PATH; or set -gx PATH $PATH "$HOME/.local/bin" # Lite Explorer'
        append "$dir/lite-explorer.fish" ;;
    *) append "$HOME/.profile" ;;
esac

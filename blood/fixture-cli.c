// Stand-in for the three CLI programs on a disposable runner.
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <stdlib.h>
int main(int argc, char **argv) {
    char input[1024] = {0};
    if (access("Source.md", R_OK) || getenv("TRACES_PROBE")) return 1;
    if (argc == 7 && !strcmp(argv[1], "-p") && !strcmp(argv[3], "--cwd") &&
        strstr(argv[2], "synthetic café")) return puts("Grok CLI") < 0;
    size_t n = fread(input, 1, sizeof(input)-1, stdin);
    if (!n || !strstr(input, "synthetic café")) return 2;
    if (argc == 6 && !strcmp(argv[1], "exec") && !strcmp(argv[5], "-")) return puts("Codex CLI") < 0;
    if (argc == 4 && !strcmp(argv[1], "-p") && !strcmp(argv[3], "text")) return puts("Claude CLI") < 0;
    return 3;
}

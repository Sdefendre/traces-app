// One line per request and reply. Note text is JSON escaped by the worker.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char *line;
static size_t capacity;

uint64_t traces_next(void) {
    ssize_t n = getline(&line, &capacity, stdin);
    return n > 0 ? (uint64_t)n : 0;
}
void traces_read(uint8_t *out, uint64_t n) {
    memcpy(out, line, n);
}
void traces_send(const uint8_t *data, uint64_t n) {
    if (fwrite(data, 1, n, stdout) != n || putchar('\n') == EOF || fflush(stdout)) exit(1);
}

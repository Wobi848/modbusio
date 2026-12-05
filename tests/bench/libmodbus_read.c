/* Reads the same block as tests/bench.rs with libmodbus (QModMaster's library) and prints the
 * mean time per request in microseconds. Built and run by tests/bench.rs where libmodbus exists.
 *   libmodbus_read tcp <ip> <port> <unit> <start> <count> <requests>
 *   libmodbus_read rtu <device> <baud> <unit> <start> <count> <requests>
 */
#include <errno.h>
#include <modbus.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static double now_micros(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e6 + t.tv_nsec / 1e3;
}

int main(int argc, char **argv) {
    if (argc != 8) {
        fprintf(stderr, "usage: see the head of this file\n");
        return 2;
    }
    int unit = atoi(argv[4]), start = atoi(argv[5]), count = atoi(argv[6]), requests = atoi(argv[7]);
    modbus_t *context = strcmp(argv[1], "tcp") == 0
        ? modbus_new_tcp(argv[2], atoi(argv[3]))
        : modbus_new_rtu(argv[2], atoi(argv[3]), 'E', 8, 1);
    if (context == NULL || modbus_set_slave(context, unit) != 0 || modbus_connect(context) != 0) {
        fprintf(stderr, "cannot connect: %s\n", modbus_strerror(errno));
        return 1;
    }
    uint16_t registers[125];
    double begin = now_micros();
    for (int done = 0; done < requests; done++) {
        if (modbus_read_registers(context, start, count, registers) != count) {
            fprintf(stderr, "read failed: %s\n", modbus_strerror(errno));
            return 1;
        }
    }
    printf("%.1f\n", (now_micros() - begin) / requests);
    modbus_close(context);
    modbus_free(context);
    return 0;
}

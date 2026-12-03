# Reference side of the differential CPU test: runs each case on the Unicorn engine.
# usage: python unicorn_ref.py cases.json out.json [extra module folder]
import sys, json, struct
if len(sys.argv) > 3 and sys.argv[3]:
    sys.path.insert(0, sys.argv[3])
from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS
from unicorn.arm_const import *

data = json.load(open(sys.argv[1]))
CODE, SCRATCH, SP, PAD = data['CODE'], data['SCRATCH'], data['SP'], data['PAD']
REGS = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6,
        UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12]

mu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
mu.mem_map(0, 0x10000)
mu.mem_map(0x20000000, 0x10000)
scratch_init = bytes((i * 7 + 3) & 0xFF for i in range(256))
stack_init = bytes((i * 13 + 5) & 0xFF for i in range(512))

def fnv(h, b):
    for x in b:
        h = ((h ^ x) * 16777619) & 0xFFFFFFFF
    return h

out = []
for c in data['cases']:
    ops = c['ops']
    end = CODE + 2 * len(ops)
    code = b''.join(struct.pack('<H', o) for o in ops) + b''.join(struct.pack('<H', (0x1357 * (i + 1)) & 0xFFFF) for i in range(PAD))
    mu.mem_write(CODE, code)
    mu.ctl_remove_cache(CODE, CODE + len(code) + 8)
    for i, reg in enumerate(REGS):
        mu.reg_write(reg, c['regs'][i] & 0xFFFFFFFF)
    mu.reg_write(UC_ARM_REG_SP, SP)
    mu.reg_write(UC_ARM_REG_LR, 0x00000FF1)
    mu.reg_write(UC_ARM_REG_APSR, (c['flags'] & 0xF) << 28)
    mu.mem_write(SCRATCH, scratch_init)
    mu.mem_write(SP - 256, stack_init)
    err = None
    try:
        mu.emu_start(CODE | 1, end, count=16)
        if mu.reg_read(UC_ARM_REG_PC) != end:
            err = 'did not reach end'
    except UcError as e:
        err = str(e)
    regs = [mu.reg_read(r) for r in REGS] + [mu.reg_read(UC_ARM_REG_SP), mu.reg_read(UC_ARM_REG_LR)]
    flags = (mu.reg_read(UC_ARM_REG_APSR) >> 28) & 0xF
    h = fnv(2166136261, mu.mem_read(SCRATCH, 256))
    h = fnv(h, mu.mem_read(SP - 256, 512))
    out.append({'regs': regs, 'flags': flags, 'mem': h, 'err': err})
json.dump(out, open(sys.argv[2], 'w'))

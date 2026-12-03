  .syntax unified
  .cpu cortex-m0plus
  .thumb
  .eabi_attribute 24, 1
  .eabi_attribute 25, 1

  .section .vectors, "a", %progbits
  .global vectors
vectors:
  .word 0x20008000
  .word Reset_Handler
  .word NMI_Handler
  .word HardFault_Handler
  .word 0, 0, 0, 0, 0, 0, 0
  .word SVC_Handler
  .word 0, 0
  .word PendSV_Handler
  .word SysTick_Handler
  .word Default_Handler, Default_Handler, Default_Handler, IRQ3_Handler
  .word Default_Handler, IRQ5_Handler, Default_Handler, IRQ7_Handler
  .rept 24
  .word Default_Handler
  .endr

  .text
  .thumb_func
  .global Reset_Handler
Reset_Handler:
  bl main_c
  b .

  .thumb_func
Default_Handler:
  b .

  .thumb_func
  .global SVC_Handler
SVC_Handler:
  movs r0, #4
  mov r1, lr
  tst r1, r0
  beq 1f
  mrs r0, psp
  b 2f
1: mrs r0, msp
2: push {r4, lr}
  @ if the caller was unprivileged, give privilege back so the test can continue
  mrs r2, control
  movs r3, #1
  bics r2, r3
  msr control, r2
  bl SVC_Handler_C
  pop {r4, pc}

  .thumb_func
  .global HardFault_Handler
HardFault_Handler:
  movs r0, #4
  mov r1, lr
  tst r1, r0
  beq 1f
  mrs r0, psp
  b 2f
1: mrs r0, msp
2: push {r4, lr}
  bl HardFault_Handler_C
  pop {r4, pc}

  .thumb_func
  .global get_apsr
get_apsr: mrs r0, apsr
  bx lr
  .thumb_func
  .global get_ipsr
get_ipsr: mrs r0, ipsr
  bx lr
  .thumb_func
  .global get_msp
get_msp: mrs r0, msp
  bx lr
  .thumb_func
  .global get_psp
get_psp: mrs r0, psp
  bx lr
  .thumb_func
  .global get_control
get_control: mrs r0, control
  bx lr
  .thumb_func
  .global get_primask
get_primask: mrs r0, primask
  bx lr
  .thumb_func
  .global set_psp
set_psp: msr psp, r0
  bx lr
  .thumb_func
  .global set_control
set_control: msr control, r0
  isb
  bx lr
  .thumb_func
  .global set_primask
set_primask: msr primask, r0
  bx lr
  .thumb_func
  .global do_svc
do_svc: svc #1
  bx lr
  .thumb_func
  .global do_udf
do_udf: udf #0
  bx lr
  .thumb_func
  .global unaligned_read
unaligned_read:
  ldr r0, [r0]
  bx lr

  @ take an SVC with the stack pointer only 4-byte aligned; the handler reports the align bit
  .thumb_func
  .global sp_align_probe
sp_align_probe:
  push {r4, lr}
  mov r4, sp
  sub sp, #4
  svc #2
  mov r0, sp
  mov sp, r4
  subs r0, r4, r0
  pop {r4, pc}

  @ ---- fuzz support ----
  .thumb_func
  .global load_state
load_state:
  push {lr}
  bl gen_state_c
  mov r1, r0
  ldmia r1!, {r2-r6}
  mov r8, r2
  mov r9, r3
  mov r10, r4
  mov r11, r5
  mov r12, r6
  ldmia r1!, {r2}
  msr apsr_nzcvq, r2
  pop {r3}
  mov lr, r3
  ldmia r1, {r0-r7}
  bx lr

  .thumb_func
  .global record
record:
  push {r0-r7, lr}
  mrs r0, apsr
  mov r1, r8
  mov r2, r9
  mov r3, r10
  mov r4, r11
  mov r5, r12
  push {r0-r5}
  mov r0, sp
  bl record_c
  add sp, #24
  pop {r0-r7, pc}

  .thumb_func
  .global fuzz_run
fuzz_run:
  push {r4-r7, lr}
  mov r4, r8
  mov r5, r9
  mov r6, r10
  mov r7, r11
  push {r4-r7}
  @ reserve 64 words of known content above the working stack pointer for SP-relative accesses
  ldr r0, =0x5A5A0000
  movs r1, #64
1: push {r0}
  adds r0, #1
  subs r1, #1
  bne 1b
  bl fuzz_body
  add sp, #256
  pop {r4-r7}
  mov r8, r4
  mov r9, r5
  mov r10, r6
  mov r11, r7
  pop {r4-r7, pc}
  .ltorg

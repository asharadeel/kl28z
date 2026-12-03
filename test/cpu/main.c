/* CPU conformance test. The same binary runs on Arm's FVP_MPS2_Cortex-M0plus reference model
   and on the emulator; the two serial logs must match exactly. No C library is used. */
typedef unsigned int u32;
typedef unsigned char u8;

#define REG(a) (*(volatile u32 *)(a))
#define UART_DATA  REG(0x40004000)
#define UART_STATE REG(0x40004004)
#define UART_CTRL  REG(0x40004008)
#define UART_BAUD  REG(0x40004010)
#define SYST_CSR   REG(0xE000E010)
#define SYST_RVR   REG(0xE000E014)
#define SYST_CVR   REG(0xE000E018)
#define NVIC_ISER  REG(0xE000E100)
#define NVIC_ICER  REG(0xE000E180)
#define NVIC_ISPR  REG(0xE000E200)
#define NVIC_ICPR  REG(0xE000E280)
#define NVIC_IPR0  REG(0xE000E400)
#define SCB_CPUID  REG(0xE000ED00)
#define SCB_ICSR   REG(0xE000ED04)
#define SCB_CCR    REG(0xE000ED14)
#define SCB_SHPR2  REG(0xE000ED1C)
#define SCB_SHPR3  REG(0xE000ED20)

extern u32 Image$$RW_RAM$$ZI$$Base[], Image$$RW_RAM$$ZI$$Limit[];
extern const u32 fuzz_desc[];
extern void fuzz_run(void);
extern u32 get_apsr(void), get_ipsr(void), get_msp(void), get_psp(void), get_control(void), get_primask(void);
extern void set_psp(u32), set_control(u32), set_primask(u32), do_svc(void), do_udf(void);
extern u32 unaligned_read(u32 addr);
extern u32 sp_align_probe(void);

u32 scratch[64];
static u32 hash, count;
volatile u32 trace_n;

static void putc_(u32 c) { while (UART_STATE & 1) {} UART_DATA = c; }
static void puts_(const char *s) { while (*s) putc_((u8)*s++); }
static void hex(u32 v) { for (int i = 28; i >= 0; i -= 4) putc_("0123456789ABCDEF"[(v >> i) & 15]); }
static void line(const char *tag, u32 v) { puts_(tag); putc_(' '); hex(v); putc_('\n'); }

/* Each block starts from pseudo-random register values. The descriptor word says which
   registers must instead hold a scratch address (bits 0-3 reg, 4-11 offset) or a small offset
   (bits 12-15 reg, 16-23 value) so that the block's memory instruction is valid. */
static u32 prng = 0x1234567u, blk, st_buf[14];
static const u32 edge[32] = {0, 1, 2, 3, 0x7F, 0x80, 0xFF, 0x100, 0x7FFF, 0x8000, 0xFFFF, 0x10000, 0x7FFFFFFF, 0x80000000u,
  0xFFFFFFFFu, 0xFFFFFFFEu, 31, 32, 33, 255, 256, 0x55555555, 0xAAAAAAAAu, 4, 8, 16, 0x80000001u, 0xFFFF0000u, 0x00FF00FF, 0xFF00FF00u, 24, 0x7FFFFFFE};
static u32 rnd(void) { prng ^= prng << 13; prng ^= prng >> 17; prng ^= prng << 5; return prng; }
static u32 val(void) {
  u32 k = rnd() & 3;
  if (k == 0) return edge[rnd() & 31];
  if (k == 1) return rnd() & 63;
  if (k == 2) return (rnd() & 0xFF) << ((rnd() & 3) * 8);
  return rnd();
}
u32 *gen_state_c(void) {
  u32 d = fuzz_desc[blk++];
  for (int i = 0; i < 14; i++) st_buf[i] = val();
  st_buf[5] &= 0xF0000000u;
  u32 a = d & 15, b = (d >> 12) & 15;
  if (a != 15) st_buf[6 + a] = (u32)scratch + ((d >> 4) & 0xFF);
  if (b != 15) st_buf[6 + b] = (d >> 16) & 0xFF;
  return st_buf;
}

void record_c(const u32 *frame) {
  for (int i = 0; i < 15; i++) hash = (hash ^ frame[i]) * 16777619u;
  if ((++count & 15) == 0) {
    for (int i = 0; i < 64; i++) hash = (hash ^ scratch[i]) * 16777619u;
    hex(count); putc_(' '); hex(hash); putc_('\n');
  }
}

/* ---- exception tests ---- */
static volatile u32 seq;
static void ev(const char *what, u32 v) { puts_("  "); hex(seq++); putc_(' '); line(what, v); }

void SVC_Handler_C(u32 *frame, u32 lr) {
  ev("svc ipsr", get_ipsr());
  ev("svc lr", lr);
  ev("svc ret-pc low bits", frame[6] & 1);
  ev("svc xpsr T", (frame[7] >> 24) & 1);
  ev("svc xpsr align", (frame[7] >> 9) & 1);
  ev("svc frame aligned8", ((u32)frame & 7) == 0);
  ev("svc icsr vectactive", SCB_ICSR & 0x3F);
  SCB_ICSR = (1u << 28) | (1u << 26);          /* pend PendSV and SysTick */
  ev("svc icsr pending bits", (SCB_ICSR >> 26) & 5);
  ev("svc icsr vectpending", (SCB_ICSR >> 12) & 0x3F);
  NVIC_ISPR = 1u << 3;                         /* IRQ3: higher priority than SVC -> preempts now */
  ev("svc after irq3 pend", 0);
  NVIC_ISPR = 1u << 5;                         /* IRQ5: same priority as SVC -> waits */
  ev("svc after irq5 pend", (NVIC_ISPR >> 5) & 1);
}
void PendSV_Handler(void) { ev("pendsv ipsr", get_ipsr()); ev("pendsv icsr", SCB_ICSR & 0x3F); }
void SysTick_Handler(void) { ev("systick ipsr", get_ipsr()); SYST_CSR = 0; }
void IRQ3_Handler(void) { ev("irq3 ipsr", get_ipsr()); ev("irq3 rettobase-ish active", SCB_ICSR & 0x3F); }
void IRQ5_Handler(void) { ev("irq5 ipsr", get_ipsr()); }
void IRQ7_Handler(void) { ev("irq7 ipsr", get_ipsr()); ev("irq7 primask", get_primask()); }
void NMI_Handler(void) { ev("nmi ipsr", get_ipsr()); }
void HardFault_Handler_C(u32 *frame, u32 lr) {
  ev("hardfault ipsr", get_ipsr());
  ev("hardfault lr", lr);
  ev("hardfault stacked r0", frame[0]);
  frame[6] += 2;                               /* step over the faulting 16-bit instruction */
}

static void exception_tests(void) {
  puts_("EXC\n");
  line("cpuid", SCB_CPUID & 0xFF0FFFF0);
  line("ccr", SCB_CCR);
  NVIC_IPR0 = 0xFFFFFFFF; line("ipr0 readback", NVIC_IPR0); NVIC_IPR0 = 0;
  SCB_SHPR2 = 0xFFFFFFFF; line("shpr2 readback", SCB_SHPR2);
  SCB_SHPR3 = 0xFFFFFFFF; line("shpr3 readback", SCB_SHPR3);
  SCB_SHPR2 = 0x80u << 24;                     /* SVC priority 0x80 */
  SCB_SHPR3 = (0xC0u << 16) | (0x40u << 24);   /* PendSV 0xC0, SysTick 0x40 */
  REG(0xE000E400) = 0x00u << 24;               /* IRQ3 priority 0 */
  REG(0xE000E404) = (0x80u << 8) | (0xC0u << 24); /* IRQ5 0x80, IRQ7 0xC0 */
  NVIC_ISER = (1u << 3) | (1u << 5) | (1u << 7);
  line("iser", NVIC_ISER & 0xA8);
  line("thread ipsr", get_ipsr());
  line("thread control", get_control());

  puts_("svc from msp thread\n"); seq = 0;
  do_svc();
  ev("back in thread", get_ipsr());

  puts_("primask\n"); seq = 0;
  set_primask(1);
  NVIC_ISPR = 1u << 7;
  ev("masked: pending", (NVIC_ISPR >> 7) & 1);
  ev("masked: vectpending", (SCB_ICSR >> 12) & 0x3F);
  ev("masked: isrpending", (SCB_ICSR >> 22) & 1);
  set_primask(0);
  ev("unmasked", (NVIC_ISPR >> 7) & 1);
  NVIC_ISPR = 1u << 7; NVIC_ICPR = 1u << 7;    /* cannot be taken: pended and cleared with it... */
  ev("after set+clear", (NVIC_ISPR >> 7) & 1);
  NVIC_ICER = 1u << 7; NVIC_ISPR = 1u << 7;
  ev("disabled: pending", (NVIC_ISPR >> 7) & 1);
  ev("disabled: vectpending", (SCB_ICSR >> 12) & 0x3F);
  NVIC_ICPR = 1u << 7; NVIC_ISER = 1u << 7;

  puts_("psp thread\n"); seq = 0;
  static u32 pstack[128];
  for (int i = 0; i < 128; i++) pstack[i] = 0xA5A50000u + i;
  set_psp((u32)&pstack[120]);
  ev("psp readback", get_psp() - (u32)pstack);
  set_control(2);
  ev("control", get_control());
  ev("msp differs from psp", get_msp() != get_psp());
  do_svc();
  ev("psp after svc", get_psp() - (u32)pstack);
  ev("sp unaligned probe", sp_align_probe());
  set_control(3);                              /* unprivileged, PSP */
  ev("control unpriv", get_control());
  set_primask(1);                              /* ignored when unprivileged */
  ev("primask read unpriv", get_primask());
  ev("msp read unpriv", get_msp());
  set_control(0);                              /* ignored when unprivileged */
  ev("control still", get_control());
  do_svc();                                    /* handler restores privilege (see asm) */
  ev("control after priv restore", get_control());
  set_control(0);
  ev("control back", get_control());

  puts_("faults\n"); seq = 0;
  do_udf();
  ev("after udf", 1);
  ev("unaligned read result", unaligned_read((u32)scratch + 1));
  ev("after unaligned", 1);
  set_primask(1);
  do_svc();                                    /* SVC with PRIMASK set escalates to HardFault */
  set_primask(0);
  ev("after masked svc", 1);

  puts_("systick\n"); seq = 0;
  SYST_RVR = 0xFFFFFF; SYST_CVR = 0; SYST_CSR = 5;
  u32 a = SYST_CVR, b = SYST_CVR;
  ev("counts down", a > b);
  ev("cvr below reload", a <= 0xFFFFFF);
  SYST_CSR = 0;
  ev("stopped stays", SYST_CVR == SYST_CVR);
  SYST_RVR = 200; SYST_CVR = 0; SYST_CSR = 7;
  for (volatile int i = 0; i < 2000 && SYST_CSR; i++) {}
  ev("systick fired and disabled itself", SYST_CSR == 0);
  SYST_RVR = 50; SYST_CVR = 0; SYST_CSR = 5;
  for (volatile int i = 0; i < 500; i++) {}
  ev("countflag set", (SYST_CSR >> 16) & 1);
  ev("countflag cleared by read", (SYST_CSR >> 16) & 1);
  SYST_CSR = 0;
  puts_("nmi\n"); seq = 0;
  SCB_ICSR = 1u << 31;
  ev("after nmi", 1);
}

void main_c(void) {
  for (u32 *p = Image$$RW_RAM$$ZI$$Base; p < Image$$RW_RAM$$ZI$$Limit; p++) *p = 0;
  UART_BAUD = 16; UART_CTRL = 1;
  puts_("START\n");
  for (int i = 0; i < 64; i++) scratch[i] = 0x9E3779B9u * (u32)(i + 1);
  hash = 2166136261u; count = 0; blk = 0;
  fuzz_run();
  line("FUZZ-END", hash);
  exception_tests();
  puts_("DONE\n");
  putc_(4);
  for (;;) {}
}

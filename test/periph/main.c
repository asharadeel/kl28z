/* Peripheral test firmware. It drives the emulated peripherals through NXP's own SDK drivers
   (from the MKL28Z7 device pack) and leaves the results in res[] for test/periph/run.js to check. */
#include "fsl_common.h"
#include "fsl_clock.h"
#include "fsl_port.h"
#include "fsl_lpi2c.h"
#include "fsl_tsi_v4.h"
#include "fsl_lptmr.h"
#include "fsl_rtc.h"
#include "fsl_crc.h"
#include "fsl_adc16.h"
#include "fsl_dac.h"
#include "fsl_intmux.h"
#include "fsl_wdog32.h"

volatile uint32_t res[48];
volatile uint32_t stage, lptmr0_hits, lptmr1_hits, rtc_seconds, want_touch;

static status_t i2c_read(uint8_t addr, uint8_t reg, uint8_t *buf, size_t n)
{
    lpi2c_master_transfer_t t = {0};
    t.slaveAddress = addr; t.direction = kLPI2C_Read; t.subaddress = reg; t.subaddressSize = 1; t.data = buf; t.dataSize = n;
    return LPI2C_MasterTransferBlocking(LPI2C0, &t);
}
static status_t i2c_write(uint8_t addr, uint8_t reg, uint8_t v)
{
    lpi2c_master_transfer_t t = {0};
    t.slaveAddress = addr; t.direction = kLPI2C_Write; t.subaddress = reg; t.subaddressSize = 1; t.data = &v; t.dataSize = 1;
    return LPI2C_MasterTransferBlocking(LPI2C0, &t);
}
static uint32_t tsi_scan(uint8_t ch)
{
    TSI_SetMeasuredChannelNumber(TSI0, ch);
    TSI_StartSoftwareTrigger(TSI0);
    while (!(TSI_GetStatusFlags(TSI0) & kTSI_EndOfScanFlag)) {}
    TSI_ClearStatusFlags(TSI0, kTSI_EndOfScanFlag);
    return TSI_GetCounter(TSI0);
}
static uint32_t adc_read(uint32_t ch, bool muxB)
{
    adc16_channel_config_t c = {0};
    ADC16_SetChannelMuxMode(ADC0, muxB ? kADC16_ChannelMuxB : kADC16_ChannelMuxA);
    c.channelNumber = ch;
    ADC16_SetChannelConfig(ADC0, 0, &c);
    while (!(ADC16_GetChannelStatusFlags(ADC0, 0) & kADC16_ChannelConversionDoneFlag)) {}
    return ADC16_GetChannelConversionValue(ADC0, 0);
}

void LPTMR0_IRQHandler(void) { LPTMR_ClearStatusFlags(LPTMR0, kLPTMR_TimerCompareFlag); lptmr0_hits++; }
void LPTMR1_IRQHandler(void) { LPTMR_ClearStatusFlags(LPTMR1, kLPTMR_TimerCompareFlag); lptmr1_hits++; }
void RTC_Seconds_IRQHandler(void) { rtc_seconds++; }

int main(void)
{
    uint8_t b[8];
    /* SIRC (8 MHz) with its DIV3 output on: the function clock for LPI2C0 */
    SCG->SIRCDIV = SCG_SIRCDIV_SIRCDIV3(1) | SCG_SIRCDIV_SIRCDIV2(1) | SCG_SIRCDIV_SIRCDIV1(1);
    stage = 1;

    /* ---- I2C sensors ---- */
    CLOCK_EnableClock(kCLOCK_PortE);
    PORT_SetPinMux(PORTE, 24, kPORT_MuxAlt5);
    PORT_SetPinMux(PORTE, 25, kPORT_MuxAlt5);
    CLOCK_SetIpSrc(kCLOCK_Lpi2c0, kCLOCK_IpSrcSircAsync);
    lpi2c_master_config_t ic;
    LPI2C_MasterGetDefaultConfig(&ic);
    ic.baudRate_Hz = 100000;
    LPI2C_MasterInit(LPI2C0, &ic, CLOCK_GetIpFreq(kCLOCK_Lpi2c0));
    res[0] = (uint32_t)i2c_read(0x1E, 0x0D, b, 1); res[1] = b[0];          /* accelerometer WHO_AM_I */
    res[2] = (uint32_t)i2c_read(0x20, 0x0C, b, 1); res[3] = b[0];          /* gyroscope WHO_AM_I */
    res[4] = (uint32_t)i2c_read(0x55, 0x00, b, 1);                         /* nobody there: NAK */
    res[5] = (uint32_t)i2c_write(0x1E, 0x2A, 0x01);                        /* accelerometer active, 800 Hz */
    for (volatile int i = 0; i < 20000; i++) {}
    res[6] = (uint32_t)i2c_read(0x1E, 0x00, b, 7);
    res[7] = b[0];
    res[8] = (uint32_t)(int32_t)((int16_t)((b[1] << 8) | b[2]) >> 2);
    res[9] = (uint32_t)(int32_t)((int16_t)((b[3] << 8) | b[4]) >> 2);
    res[10] = (uint32_t)(int32_t)((int16_t)((b[5] << 8) | b[6]) >> 2);
    res[11] = (uint32_t)i2c_write(0x20, 0x13, 0x02);                       /* gyroscope active */
    for (volatile int i = 0; i < 20000; i++) {}
    res[12] = (uint32_t)i2c_read(0x20, 0x01, b, 6);
    res[13] = (uint32_t)(int32_t)(int16_t)((b[4] << 8) | b[5]);
    stage = 2;

    /* ---- touch slider ---- */
    tsi_config_t tc;
    TSI_GetNormalModeDefaultConfig(&tc);
    TSI_Init(TSI0, &tc);
    TSI_EnableModule(TSI0, true);
    res[14] = tsi_scan(2); res[15] = tsi_scan(3);
    want_touch = 1;                                    /* the test harness now touches the slider */
    while (want_touch == 1) {}
    res[16] = tsi_scan(2); res[17] = tsi_scan(3);
    stage = 3;

    /* ---- light sensor, and the DAC looped back into the ADC ---- */
    adc16_config_t ac;
    ADC16_GetDefaultConfig(&ac);
    ac.resolution = kADC16_Resolution16Bit;
    ADC16_Init(ADC0, &ac);
    res[18] = adc_read(6, true);
    dac_config_t dc;
    DAC_GetDefaultConfig(&dc);
    DAC_Init(DAC0, &dc);
    DAC_Enable(DAC0, true);
    DAC_SetBufferValue(DAC0, 0, 2047);
    res[19] = adc_read(23, false);
    stage = 4;

    /* ---- CRC ---- */
    static const char msg[] = "123456789";
    crc_config_t cc;
    cc.polynomial = 0x1021; cc.seed = 0xFFFF; cc.reflectIn = false; cc.reflectOut = false;
    cc.complementChecksum = false; cc.crcBits = kCrcBits16; cc.crcResult = kCrcFinalChecksum;
    CRC_Init(CRC0, &cc);
    CRC_WriteData(CRC0, (const uint8_t *)msg, 9);
    res[20] = CRC_Get16bitResult(CRC0);
    cc.polynomial = 0x04C11DB7; cc.seed = 0xFFFFFFFFu; cc.reflectIn = true; cc.reflectOut = true;
    cc.complementChecksum = true; cc.crcBits = kCrcBits32;
    CRC_Init(CRC0, &cc);
    CRC_WriteData(CRC0, (const uint8_t *)msg, 9);
    res[21] = CRC_Get32bitResult(CRC0);
    cc.polynomial = 0x8005; cc.seed = 0; cc.reflectIn = true; cc.reflectOut = true;
    cc.complementChecksum = false; cc.crcBits = kCrcBits16;
    CRC_Init(CRC0, &cc);
    CRC_WriteData(CRC0, (const uint8_t *)msg, 9);
    res[22] = CRC_Get16bitResult(CRC0);
    stage = 5;

    /* ---- LPTMR0 (direct interrupt) and LPTMR1 (through INTMUX0) from the 1 kHz LPO ---- */
    lptmr_config_t lc;
    LPTMR_GetDefaultConfig(&lc);                      /* LPO 1 kHz, prescaler bypassed */
    LPTMR_Init(LPTMR0, &lc);
    LPTMR_SetTimerPeriod(LPTMR0, 50);                 /* 50 ms */
    LPTMR_EnableInterrupts(LPTMR0, kLPTMR_TimerInterruptEnable);
    EnableIRQ(LPTMR0_IRQn);
    INTMUX_Init(INTMUX0);
    INTMUX_EnableInterrupt(INTMUX0, 0, LPTMR1_IRQn);
    LPTMR_Init(LPTMR1, &lc);
    LPTMR_SetTimerPeriod(LPTMR1, 20);                 /* 20 ms */
    LPTMR_EnableInterrupts(LPTMR1, kLPTMR_TimerInterruptEnable);
    LPTMR_StartTimer(LPTMR0);
    LPTMR_StartTimer(LPTMR1);
    stage = 6;                                        /* the harness notes the time here ... */
    while (lptmr0_hits < 10) {}
    stage = 7;                                        /* ... and here: 10 x 50 ms later */
    res[23] = lptmr1_hits;
    res[24] = LPTMR_GetCurrentTimerCount(LPTMR0);
    LPTMR_StopTimer(LPTMR0); LPTMR_StopTimer(LPTMR1);

    /* ---- RTC ---- */
    rtc_config_t rc;
    rtc_datetime_t dt = { 2026, 12, 3, 23, 59, 58 };
    RTC_GetDefaultConfig(&rc);
    RTC_Init(RTC, &rc);
    RTC->CR |= RTC_CR_OSCE_MASK;
    RTC_StopTimer(RTC);
    RTC_SetDatetime(RTC, &dt);
    RTC_EnableInterrupts(RTC, kRTC_SecondsInterruptEnable);
    EnableIRQ(RTC_Seconds_IRQn);
    RTC_StartTimer(RTC);
    stage = 8;
    while (rtc_seconds < 3) {}
    stage = 9;
    RTC_GetDatetime(RTC, &dt);
    res[25] = dt.day; res[26] = dt.hour * 3600u + dt.minute * 60u + dt.second;
    res[27] = RTC->TPR;

    /* ---- watchdog: enable it with a 100 ms timeout, feed it three times, then stop feeding ---- */
    wdog32_config_t wc;
    WDOG32_GetDefaultConfig(&wc);
    wc.timeoutValue = 100;                            /* LPO 1 kHz */
    WDOG32_Init(WDOG0, &wc);
    for (int k = 0; k < 3; k++) {
        for (volatile int i = 0; i < 30000; i++) {}
        WDOG32_Refresh(WDOG0);
    }
    stage = 10;
    for (;;) {}                                       /* the chip must be reset from here */
}

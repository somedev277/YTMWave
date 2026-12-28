using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

namespace YtmWaveVoiceMeter
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr ppDevices);
        [PreserveSig]
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
        [PreserveSig]
        int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig]
        int Initialize(int ShareMode, int StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
        int GetBufferSize(out uint pNumBufferFrames);
        int GetStreamLatency(out long phnsLatency);
        int GetCurrentPadding(out uint pNumPaddingFrames);
        int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        [PreserveSig]
        int GetMixFormat(out IntPtr ppDeviceFormat);
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig]
        int Start();
        [PreserveSig]
        int Stop();
        int Reset();
        int SetEventHandle(IntPtr eventHandle);
        [PreserveSig]
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig]
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig]
        int ReleaseBuffer(uint NumFramesRead);
        [PreserveSig]
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    internal struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    // Stereo Mid/Side + Formant + Spectral Flatness + Percentile AGC vocal analyzer
    internal sealed class StereoVocalAnalyzer
    {
        private static readonly float[] BandEdges = { 180f, 340f, 640f, 1200f, 2200f, 4200f };
        private const float BgRiseMs = 620f;
        private const float BgFallMs = 95f;
        private const float BgMargin = 1.15f;
        private const float TonalFloor = 0.06f;
        private const int HistoryLen = 180;
        private const float LowPct = 0.25f;
        private const float HighPct = 0.96f;
        private const float MinRangeDb = 13.0f;
        private const float AttackMs = 18f;
        private const float ReleaseMs = 165f;
        private const float BandAttackMs = 22f;
        private const float BandReleaseMs = 155f;
        private const float BandPeakDecayMs = 2600f;

        private float[] background = new float[0];
        private readonly float[] history = new float[HistoryLen];
        private readonly float[] sorted = new float[HistoryLen];
        private int historyCount = 0;
        private int historyNext = 0;
        private float stereoActive = 1f;

        public float Level = 0f;
        public float Presence = 0f;
        public readonly float[] Bands = new float[5];
        private readonly float[] bandPeak = { 0.001f, 0.001f, 0.001f, 0.001f, 0.001f };

        private static float VocalWeight(float f)
        {
            if (f < 165f) return 0f;
            if (f < 300f) return (f - 165f) / 135f * 0.55f;
            if (f < 950f) return 0.55f + (f - 300f) / 650f * 0.45f;
            if (f <= 3100f) return 1f;
            if (f < 4800f) return 1f - (f - 3100f) / 1700f;
            return 0f;
        }

        private static float Clamp01(float v)
        {
            return v < 0f ? 0f : v > 1f ? 1f : v;
        }

        public bool Analyze(float[] midMag, float[] sideMag, int bins, float sampleRateHz, float dtMs, float sensitivity)
        {
            float dt = Math.Max(4f, Math.Min(150f, dtMs));
            float binHz = sampleRateHz / (bins * 2f);
            bool first = background.Length != bins;
            if (first) background = new float[bins];

            float rise = 1f - (float)Math.Exp(-dt / BgRiseMs);
            float fall = 1f - (float)Math.Exp(-dt / BgFallMs);

            float midTotal = 0f;
            float sideTotal = 0f;
            for (int k = 1; k < bins; k++)
            {
                float f = k * binHz;
                if (f >= 200f && f <= 4800f)
                {
                    midTotal += midMag[k];
                    sideTotal += sideMag[k];
                }
            }

            float instStereo = sideTotal > midTotal * 0.05f ? 1f : 0f;
            stereoActive += (instStereo - stereoActive) * (1f - (float)Math.Exp(-dt / 600f));

            float vocalEnergy = 0f;
            float weightSum = 0f;
            double logSum = 0.0;
            double linSum = 0.0;
            int vocalBins = 0;
            float highNoise = 0f;
            int highBins = 0;
            float bassEnergy = 0f;
            int bassBins = 0;
            bool any = false;
            float[] bandEnergy = new float[5];

            for (int k = 1; k < bins; k++)
            {
                float f = k * binHz;
                float mRaw = midMag[k];
                float sRaw = sideMag[k];
                if (mRaw > 0.00015f) any = true;

                float centerRatio = stereoActive > 0.1f
                    ? Clamp01(1f - (sRaw / (mRaw + 1e-6f)) * 0.85f * stereoActive)
                    : 1f;
                float centered = mRaw * (0.10f + 0.90f * (float)Math.Pow(centerRatio, 1.35));

                float bg = first ? centered : background[k];
                background[k] = bg + (centered - bg) * (centered > bg ? rise : fall);
                float fg = Math.Max(0f, centered - bg * BgMargin);

                if (f >= 45f && f < 160f)
                {
                    bassEnergy += mRaw * mRaw;
                    bassBins++;
                }
                else if (f >= 5200f && f <= 10500f)
                {
                    highNoise += mRaw * mRaw;
                    highBins++;
                }

                float w = VocalWeight(f);
                if (w > 0f)
                {
                    vocalEnergy += w * fg * fg;
                    weightSum += w;
                    double p = fg + 0.00035;
                    logSum += Math.Log(p);
                    linSum += p;
                    vocalBins++;
                }

                if (f >= BandEdges[0] && f < BandEdges[5])
                {
                    for (int b = 0; b < 5; b++)
                    {
                        if (f >= BandEdges[b] && f < BandEdges[b + 1])
                        {
                            bandEnergy[b] += fg * fg;
                            break;
                        }
                    }
                }
            }

            if (!any)
            {
                float kRel = 1f - (float)Math.Exp(-dt / ReleaseMs);
                Level += (0f - Level) * kRel;
                Presence += (0f - Presence) * kRel;
                for (int b = 0; b < 5; b++) Bands[b] += (0f - Bands[b]) * kRel;
                return Level > 0.008f;
            }

            float flatness = (vocalBins > 0 && linSum > 0.0)
                ? Clamp01((float)(Math.Exp(logSum / vocalBins) / (linSum / vocalBins)))
                : 1f;
            float tonal = Clamp01(1f - flatness);

            float meanVocal = vocalEnergy / Math.Max(weightSum, 1f);
            float meanHigh = highBins > 0 ? highNoise / highBins : 0f;
            float meanBass = bassBins > 0 ? bassEnergy / bassBins : 0f;

            float sibilanceRatio = meanHigh / (meanVocal + 1e-6f);
            float cymbalDuck = (sibilanceRatio > 1.8f && flatness > 0.42f)
                ? Clamp01(1f - (sibilanceRatio - 1.8f) * 0.25f)
                : 1f;

            float bassRatio = meanBass / (meanVocal + 1e-6f);
            float kickDuck = (bassRatio > 16f && tonal < 0.35f) ? 0.55f : 1f;

            float centerDominance = midTotal / (midTotal + sideTotal + 1e-6f);
            float stereoBoost = stereoActive > 0.1f
                ? 0.38f + 0.62f * Clamp01((centerDominance - 0.34f) / 0.36f)
                : 1f;

            float shaped = meanVocal * (TonalFloor + (1f - TonalFloor) * tonal) * cymbalDuck * kickDuck * stereoBoost;
            float db = 10f * (float)Math.Log10(shaped + 1e-9f);

            history[historyNext] = db;
            historyNext = (historyNext + 1) % HistoryLen;
            if (historyCount < HistoryLen) historyCount++;
            Array.Copy(history, 0, sorted, 0, historyCount);
            Array.Sort(sorted, 0, historyCount);

            float lo = sorted[(int)((historyCount - 1) * LowPct)];
            float hi = Math.Max(sorted[(int)((historyCount - 1) * HighPct)], lo + MinRangeDb);
            float gamma = 1.9f - Clamp01(sensitivity) * 0.7f;
            float rawTarget = Clamp01((db - lo) / (hi - lo));
            float target = (float)Math.Pow(rawTarget, gamma);

            float kEnv = 1f - (float)Math.Exp(-dt / (target > Level ? AttackMs : ReleaseMs));
            Level += (target - Level) * kEnv;

            float rawPresence = Clamp01(tonal * 0.88f + centerDominance * 0.45f - 0.28f) * Clamp01(rawTarget * 1.5f);
            float kPres = 1f - (float)Math.Exp(-dt / (rawPresence > Presence ? 45f : 220f));
            Presence += (rawPresence - Presence) * kPres;

            float peakDecay = (float)Math.Exp(-dt / BandPeakDecayMs);
            for (int b = 0; b < 5; b++)
            {
                float v = bandEnergy[b] * cymbalDuck * stereoBoost;
                bandPeak[b] = Math.Max(v, Math.Max(bandPeak[b] * peakDecay, 1e-7f));
                float t = (float)Math.Pow(Clamp01(v / bandPeak[b]), 0.58f);
                float kb = 1f - (float)Math.Exp(-dt / (t > Bands[b] ? BandAttackMs : BandReleaseMs));
                Bands[b] += (t - Bands[b]) * kb;
            }
            return true;
        }
    }

    internal static class Program
    {
        private const int FftSize = 1024;
        private const int AudClntStreamFlagsLoopback = 0x00020000;
        private const int AudClntBufferFlagsSilent = 0x02;

        private static readonly float[] Hann = BuildHann(FftSize);

        private static float[] BuildHann(int n)
        {
            float[] w = new float[n];
            for (int i = 0; i < n; i++)
            {
                w[i] = 0.5f * (1f - (float)Math.Cos(2.0 * Math.PI * i / (n - 1)));
            }
            return w;
        }

        private static void FftRadix2(float[] re, float[] im)
        {
            int n = re.Length;
            int j = 0;
            for (int i = 0; i < n; i++)
            {
                if (i < j)
                {
                    float tr = re[i]; re[i] = re[j]; re[j] = tr;
                    float ti = im[i]; im[i] = im[j]; im[j] = ti;
                }
                int m = n >> 1;
                while (m >= 1 && j >= m) { j -= m; m >>= 1; }
                j += m;
            }
            for (int step = 2; step <= n; step <<= 1)
            {
                int half = step >> 1;
                double ang = -2.0 * Math.PI / step;
                float wReStep = (float)Math.Cos(ang);
                float wImStep = (float)Math.Sin(ang);
                for (int i = 0; i < n; i += step)
                {
                    float wRe = 1f;
                    float wIm = 0f;
                    for (int k = 0; k < half; k++)
                    {
                        int a = i + k;
                        int b = a + half;
                        float tRe = wRe * re[b] - wIm * im[b];
                        float tIm = wRe * im[b] + wIm * re[b];
                        re[b] = re[a] - tRe;
                        im[b] = im[a] - tIm;
                        re[a] += tRe;
                        im[a] += tIm;
                        float nextRe = wRe * wReStep - wIm * wImStep;
                        wIm = wRe * wImStep + wIm * wReStep;
                        wRe = nextRe;
                    }
                }
            }
        }

        private static bool TryGetDefaultDevice(IMMDeviceEnumerator enumerator, out IMMDevice device, out string id)
        {
            device = null;
            id = string.Empty;
            if (enumerator.GetDefaultAudioEndpoint(0, 1, out device) != 0 || device == null)
            {
                if (enumerator.GetDefaultAudioEndpoint(0, 0, out device) != 0 || device == null)
                {
                    return false;
                }
            }
            string rawId;
            if (device.GetId(out rawId) == 0 && !string.IsNullOrEmpty(rawId))
            {
                id = rawId;
            }
            return true;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            float sensitivity = 0.72f;
            IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            StereoVocalAnalyzer analyzer = new StereoVocalAnalyzer();

            while (true)
            {
                IMMDevice device;
                string activeDeviceId;
                if (!TryGetDefaultDevice(enumerator, out device, out activeDeviceId))
                {
                    Thread.Sleep(1500);
                    continue;
                }

                Guid iidAudioClient = new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
                object clientObj;
                if (device.Activate(ref iidAudioClient, 0x17, IntPtr.Zero, out clientObj) != 0 || clientObj == null)
                {
                    Thread.Sleep(1500);
                    continue;
                }
                IAudioClient client = (IAudioClient)clientObj;

                IntPtr pFormat;
                if (client.GetMixFormat(out pFormat) != 0 || pFormat == IntPtr.Zero)
                {
                    Thread.Sleep(1500);
                    continue;
                }
                WAVEFORMATEX fmt = (WAVEFORMATEX)Marshal.PtrToStructure(pFormat, typeof(WAVEFORMATEX));
                bool isFloat = fmt.wBitsPerSample == 32;
                int channels = Math.Max(1, (int)fmt.nChannels);
                float sampleRate = fmt.nSamplesPerSec;

                int initHr = client.Initialize(0, AudClntStreamFlagsLoopback, 1000000, 0, pFormat, IntPtr.Zero);
                Marshal.FreeCoTaskMem(pFormat);
                if (initHr != 0)
                {
                    Thread.Sleep(1500);
                    continue;
                }

                Guid iidCapture = new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
                object capObj;
                if (client.GetService(ref iidCapture, out capObj) != 0 || capObj == null)
                {
                    Thread.Sleep(1500);
                    continue;
                }
                IAudioCaptureClient capture = (IAudioCaptureClient)capObj;

                if (client.Start() != 0)
                {
                    Thread.Sleep(1500);
                    continue;
                }

                float[] midRing = new float[FftSize];
                float[] sideRing = new float[FftSize];
                int ringPos = 0;

                float[] reM = new float[FftSize];
                float[] imM = new float[FftSize];
                float[] reS = new float[FftSize];
                float[] imS = new float[FftSize];
                int bins = FftSize / 2;
                float[] midMag = new float[bins];
                float[] sideMag = new float[bins];

                bool wasActive = false;
                int lastTickMs = Environment.TickCount;
                int lastDeviceCheckMs = lastTickMs;

                try
                {
                    while (true)
                    {
                        Thread.Sleep(33);
                        int nowMs = Environment.TickCount;
                        if (unchecked(nowMs - lastDeviceCheckMs) > 2500)
                        {
                            lastDeviceCheckMs = nowMs;
                            IMMDevice probeDev;
                            string probeId;
                            if (!TryGetDefaultDevice(enumerator, out probeDev, out probeId) ||
                                (!string.IsNullOrEmpty(probeId) && probeId != activeDeviceId))
                            {
                                break;
                            }
                        }

                        uint nextPacket = 0;
                        int pkgHr = capture.GetNextPacketSize(out nextPacket);
                        if (pkgHr != 0) break;
                        bool readAny = false;
                        while (nextPacket > 0)
                        {
                            IntPtr dataPtr;
                            uint numFrames;
                            uint flags;
                            ulong devPos, qpcPos;
                            if (capture.GetBuffer(out dataPtr, out numFrames, out flags, out devPos, out qpcPos) != 0) break;
                            bool silent = (flags & AudClntBufferFlagsSilent) != 0 || dataPtr == IntPtr.Zero;
                            if (silent)
                            {
                                for (uint i = 0; i < numFrames; i++)
                                {
                                    midRing[ringPos] = 0f;
                                    sideRing[ringPos] = 0f;
                                    ringPos = (ringPos + 1) & (FftSize - 1);
                                }
                            }
                            else if (isFloat)
                            {
                                int totalFloats = (int)numFrames * channels;
                                float[] tmp = new float[totalFloats];
                                Marshal.Copy(dataPtr, tmp, 0, totalFloats);
                                for (int i = 0; i < (int)numFrames; i++)
                                {
                                    int off = i * channels;
                                    float l = tmp[off];
                                    float r = channels >= 2 ? tmp[off + 1] : l;
                                    midRing[ringPos] = 0.5f * (l + r);
                                    sideRing[ringPos] = 0.5f * (l - r);
                                    ringPos = (ringPos + 1) & (FftSize - 1);
                                }
                                readAny = true;
                            }
                            capture.ReleaseBuffer(numFrames);
                            if (capture.GetNextPacketSize(out nextPacket) != 0) break;
                        }

                        float dtMs = Math.Max(10f, Math.Min(150f, unchecked(nowMs - lastTickMs)));
                        lastTickMs = nowMs;

                        for (int i = 0; i < FftSize; i++)
                        {
                            int idx = (ringPos + i) & (FftSize - 1);
                            float h = Hann[i];
                            reM[i] = midRing[idx] * h;
                            imM[i] = 0f;
                            reS[i] = sideRing[idx] * h;
                            imS[i] = 0f;
                        }
                        FftRadix2(reM, imM);
                        FftRadix2(reS, imS);
                        float fftNorm = 2.0f / FftSize;
                        for (int k = 1; k < bins; k++)
                        {
                            midMag[k] = (float)Math.Sqrt(reM[k] * reM[k] + imM[k] * imM[k]) * fftNorm;
                            sideMag[k] = (float)Math.Sqrt(reS[k] * reS[k] + imS[k] * imS[k]) * fftNorm;
                        }

                        bool active = analyzer.Analyze(midMag, sideMag, bins, sampleRate, dtMs, sensitivity);
                        if (active || wasActive || readAny)
                        {
                            Console.Out.WriteLine(string.Format(
                                CultureInfo.InvariantCulture,
                                "{{\"l\":{0:0.000},\"p\":{1:0.000},\"b\":[{2:0.00},{3:0.00},{4:0.00},{5:0.00},{6:0.00}]}}",
                                analyzer.Level,
                                analyzer.Presence,
                                analyzer.Bands[0],
                                analyzer.Bands[1],
                                analyzer.Bands[2],
                                analyzer.Bands[3],
                                analyzer.Bands[4]
                            ));
                            Console.Out.Flush();
                            wasActive = active;
                        }
                    }
                }
                finally
                {
                    client.Stop();
                }
                Thread.Sleep(400);
            }
        }
    }
}

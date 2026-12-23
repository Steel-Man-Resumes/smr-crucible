"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { frameTip } from "../lib/interview-panel";

type Detector = { detect: (video: HTMLVideoElement) => Promise<{boundingBox: DOMRectReadOnly}[]> };

// No stream leaves this component. The interview connection owns a separate audio track.
export function PracticeMirror({ turns, hideCues = false }: { turns: readonly {role: string}[]; hideCues?: boolean }) {
  const t = useTranslations("refineryInterview.interview.mirror");
  const [on, setOn] = useState(false);
  const [coach, setCoach] = useState(false);
  const [tip, setTip] = useState<ReturnType<typeof frameTip> | "unavailable">("guide");
  const video = useRef<HTMLVideoElement>(null);
  const n = turns.filter(turn => turn.role === "user").length;
  useEffect(() => {
    const el = video.current;
    if (!on || !el) return;
    let disposed = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function release() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      el!.srcObject = null;
    }
    function close() { release(); setOn(false); }
    function hide() { if (document.hidden) close(); }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    async function start() {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 480 } }, audio: false });
        if (disposed) { s.getTracks().forEach(track => track.stop()); return; }
        stream = s;
        s.getVideoTracks()[0]?.addEventListener("ended", () => { if (!disposed) close(); }, {once:true});
        el!.srcObject = s;
        await el!.play();
      } catch {
        if (!disposed) { setTip("unavailable"); close(); }
        return;
      }
      const Native = (window as Window & { FaceDetector?: new (options: {maxDetectedFaces:number}) => Detector }).FaceDetector;
      if (!Native || disposed) return;
      try {
        const detector = new Native({maxDetectedFaces:2});
        async function tick() {
          if (disposed) return;
          try {
            const boxes = await detector.detect(el!);
            if (disposed) return;
            setTip(frameTip(el!.videoWidth, el!.videoHeight, boxes.length === 1 ? boxes[0].boundingBox : undefined));
            timer = setTimeout(tick, 1000);
          } catch { if (!disposed) setTip("guide"); }
        }
        void tick();
      } catch { /* Manual preview stays usable. */ }
    }
    void start();
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
      release();
    };
  }, [on]);

  return <section className="mt-4 space-y-3 border-t border-t-line pt-4 text-sm text-t-white">
    {!hideCues && <label className="flex items-center gap-2">
      <input type="checkbox" checked={coach} onChange={e => setCoach(e.target.checked)} />{t("coach")}
    </label>}
    {coach && <p className="text-t-amber-bright">{t(n === 0 ? "first" : n === 1 ? "next" : n < 4 ? "result" : "ask")}</p>}
    <p>{t("privacy")}</p>
    <button type="button" aria-pressed={on} className="t-focus min-h-touch border border-t-steel px-4 py-2" onClick={() => { setTip("guide"); setOn(!on); }}>{t(on ? "off" : "on")}</button>
    {on && <div className="relative max-w-xs">
      <video ref={video} muted playsInline className="w-full -scale-x-100" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-1/4 inset-y-[10%] rounded-full border-2 border-white/70" />
    </div>}
    {(on || tip === "unavailable") && <p role="status">{t(tip)}</p>}
  </section>;
}

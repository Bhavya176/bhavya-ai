import { useEffect, useRef } from "react";

/**
 * AmbientBackground — High-performance, memory-efficient ambient background.
 * Spans seamlessly across Header, Chat Canvas, and Footer.
 * Performance highlights:
 *  - Zero React re-renders on mousemove (direct DOM ref transform).
 *  - Pure radial gradients instead of heavy blur filters (0% GPU compositor blur overhead).
 *  - Direct 2D particle rendering without offscreen shadowBlur raster buffers.
 *  - Auto-pauses animation when tab is inactive.
 */
export function AmbientBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId: number;
    let width = 0;
    let height = 0;
    let isDark = document.documentElement.classList.contains("dark");

    const themeObserver = new MutationObserver(() => {
      isDark = document.documentElement.classList.contains("dark");
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    interface Particle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      radius: number;
      baseAlpha: number;
      phase: number;
      phaseSpeed: number;
    }

    let particles: Particle[] = [];

    const resize = () => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = width < 768 ? 14 : 24;
      particles = [];
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.08,
          vy: (Math.random() - 0.5) * 0.08,
          radius: Math.random() * 0.7 + 1.0,
          baseAlpha: Math.random() * 0.3 + 0.28,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: Math.random() * 0.007 + 0.004,
        });
      }
    };

    resize();
    window.addEventListener("resize", resize);

    let targetMouseX = -1000;
    let targetMouseY = -1000;
    let currentMouseX = -1000;
    let currentMouseY = -1000;

    const handleMouseMove = (e: MouseEvent) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      targetMouseX = e.clientX - rect.left;
      targetMouseY = e.clientY - rect.top;

      if (spotlightRef.current) {
        spotlightRef.current.style.transform = `translate3d(${targetMouseX}px, ${targetMouseY}px, 0) translate(-50%, -50%)`;
        spotlightRef.current.style.opacity = "1";
      }
    };

    const handleMouseLeave = () => {
      targetMouseX = -1000;
      targetMouseY = -1000;
      if (spotlightRef.current) {
        spotlightRef.current.style.opacity = "0";
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("mouseleave", handleMouseLeave, { passive: true });

    let lastTime = performance.now();

    const render = (time: number) => {
      const dt = Math.min((time - lastTime) / 1000, 0.1);
      lastTime = time;

      ctx.clearRect(0, 0, width, height);

      currentMouseX += (targetMouseX - currentMouseX) * 0.1;
      currentMouseY += (targetMouseY - currentMouseY) * 0.1;

      const connectionDist = width < 768 ? 85 : 105;
      const mouseDist = 115;

      // 1. Draw connecting constellation threads
      for (let i = 0; i < particles.length; i++) {
        const p1 = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const p2 = particles[j];
          const dx = p1.x - p2.x;
          const dy = p1.y - p2.y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < connectionDist) {
            const lineAlpha = (1 - dist / connectionDist) * 0.14;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.strokeStyle = isDark
              ? `rgba(251, 146, 60, ${lineAlpha * 0.95})`
              : `rgba(180, 120, 70, ${lineAlpha * 0.75})`;
            ctx.lineWidth = 0.7;
            ctx.stroke();
          }
        }

        // Connection to mouse
        if (currentMouseX > 0 && currentMouseY > 0) {
          const mdx = p1.x - currentMouseX;
          const mdy = p1.y - currentMouseY;
          const mdist = Math.sqrt(mdx * mdx + mdy * mdy);
          if (mdist < mouseDist) {
            const mAlpha = (1 - mdist / mouseDist) * 0.2;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(currentMouseX, currentMouseY);
            ctx.strokeStyle = isDark
              ? `rgba(251, 146, 60, ${mAlpha})`
              : `rgba(180, 120, 70, ${mAlpha * 0.85})`;
            ctx.lineWidth = 0.8;
            ctx.stroke();

            const force = (1 - mdist / mouseDist) * 3 * dt;
            p1.x += (mdx / mdist) * force * 6;
            p1.y += (mdy / mdist) * force * 6;
          }
        }
      }

      // 2. Draw particle nodes (layered circles instead of expensive shadowBlur)
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < 0) {
          p.x = 0;
          p.vx *= -1;
        } else if (p.x > width) {
          p.x = width;
          p.vx *= -1;
        }
        if (p.y < 0) {
          p.y = 0;
          p.vy *= -1;
        } else if (p.y > height) {
          p.y = height;
          p.vy *= -1;
        }

        p.phase += p.phaseSpeed;
        const pulse = Math.sin(p.phase) * 0.16;
        const currentAlpha = Math.min(Math.max(p.baseAlpha + pulse, 0.15), 0.75);

        // Soft outer glow halo
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? `rgba(251, 146, 60, ${currentAlpha * 0.22})`
          : `rgba(180, 115, 60, ${currentAlpha * 0.18})`;
        ctx.fill();

        // Crisp inner core
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? `rgba(251, 146, 60, ${currentAlpha})`
          : `rgba(180, 115, 60, ${currentAlpha * 0.72})`;
        ctx.fill();
      }

      if (!document.hidden) {
        animationFrameId = requestAnimationFrame(render);
      }
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        lastTime = performance.now();
        animationFrameId = requestAnimationFrame(render);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    animationFrameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseleave", handleMouseLeave);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      themeObserver.disconnect();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Light subtle tech grid with feathering */}
      <div
        className="absolute inset-0 bg-tech-grid opacity-18 dark:opacity-20"
        style={{
          maskImage: "radial-gradient(ellipse 90% 85% at 50% 45%, black 30%, transparent 90%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 90% 85% at 50% 45%, black 30%, transparent 90%)",
        }}
      />

      {/* High-Performance Aurora Plasma Orbs (Smooth radial gradients, zero GPU blur filter) */}
      {/* Orb 1: Soft Warm Apricot Glow */}
      <div
        className="absolute top-[4%] left-[16%] h-[460px] w-[540px] -translate-x-1/2 rounded-full animate-aurora-1"
        style={{
          background:
            "radial-gradient(ellipse at center, color-mix(in oklab, var(--color-primary) 18%, transparent) 0%, color-mix(in oklab, #f59e0b 10%, transparent) 40%, transparent 72%)",
        }}
      />

      {/* Orb 2: Soft Subtle Lavender/Sky Whisper */}
      <div
        className="absolute top-[24%] right-[10%] h-[480px] w-[480px] translate-x-1/4 rounded-full animate-aurora-2"
        style={{
          background:
            "radial-gradient(ellipse at center, color-mix(in oklab, #818cf8 14%, transparent) 0%, color-mix(in oklab, #c084fc 8%, transparent) 45%, transparent 70%)",
        }}
      />

      {/* Orb 3: Soft Golden Honey Glow */}
      <div
        className="absolute bottom-[10%] left-[25%] h-[380px] w-[500px] rounded-full animate-aurora-3"
        style={{
          background:
            "radial-gradient(ellipse at center, color-mix(in oklab, #fbbf24 13%, transparent) 0%, color-mix(in oklab, var(--color-primary) 8%, transparent) 45%, transparent 72%)",
        }}
      />

      {/* Direct DOM Cursor Spotlight (Zero React renders) */}
      <div
        ref={spotlightRef}
        className="pointer-events-none absolute left-0 top-0 rounded-full transition-opacity duration-300 ease-out"
        style={{
          width: 480,
          height: 480,
          background:
            "radial-gradient(circle, color-mix(in oklab, var(--color-primary) 10%, transparent) 0%, transparent 70%)",
          opacity: 0,
          willChange: "transform, opacity",
        }}
      />

      {/* Delicate top horizon hairline beam */}
      <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-primary/35 to-transparent" />

      {/* Particle & Constellation Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}

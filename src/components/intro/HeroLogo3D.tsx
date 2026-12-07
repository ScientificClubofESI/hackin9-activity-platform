"use client";

import type { AnimationEvent } from "react";
import Image from "next/image";
import styles from "./HeroLogo3D.module.css";

export const LOGO_3D_ASSET_SRC = "/brand/logos/LOGO 3D.png";

export const H_PATHS = [
  {
    id: "left",
    d: "M13.9054 0V44.3714L0.00025177 52.0228V0H13.9054Z",
    stroke: "#ffffff",
    delayClass: "strokeLeft",
  },
  {
    id: "primary",
    d: "M58.8466 37.6912L14.8383 63.0987C14.2598 63.4323 13.9051 64.0488 13.9051 64.716V93.2019H0V56.9801C0 56.313 0.358911 55.6965 0.937411 55.3629L45.0893 29.8709C45.7015 29.5162 46.0816 28.8617 46.0816 28.1523L46.2083 19.3523L60.2231 11.8107L59.9951 35.7023C59.9951 36.5257 59.5602 37.2816 58.8466 37.6954V37.6912Z",
    stroke: "#ffffff",
    delayClass: "strokePrimary",
  },
  {
    id: "accent",
    d: "M46.3685 15.6744V0H59.7162V7.6514L46.3685 15.6744Z",
    stroke: "#1EEBF1",
    delayClass: "strokeAccent",
  },
  {
    id: "pillar",
    d: "M46.09 93.2019V49.1894L59.9951 41.9138V93.2019H46.09Z",
    stroke: "#22b1ff",
    delayClass: "strokePillar",
  },
] as const;

export const DEPTH_EDGES = [
  { x1: 13.9, y1: 0, x2: 21.9, y2: 1.2, stroke: "#A9D5FF" },
  { x1: 13.9, y1: 44.4, x2: 21.9, y2: 45.6, stroke: "#A9D5FF" },
  { x1: 59.7, y1: 0, x2: 67.7, y2: 1.2, stroke: "#1EEBF1" },
  { x1: 59.7, y1: 7.65, x2: 67.7, y2: 8.85, stroke: "#1EEBF1" },
  { x1: 46.4, y1: 15.67, x2: 54.4, y2: 16.87, stroke: "#1EEBF1" },
  { x1: 60.2, y1: 11.8, x2: 68.2, y2: 13.0, stroke: "#A9D5FF" },
  { x1: 59.4, y1: 37.3, x2: 67.4, y2: 38.5, stroke: "#A9D5FF" },
  { x1: 13.9, y1: 93.2, x2: 21.9, y2: 94.4, stroke: "#A9D5FF" },
  { x1: 60.0, y1: 41.9, x2: 68.0, y2: 43.1, stroke: "#1476D1" },
  { x1: 60.0, y1: 93.2, x2: 68.0, y2: 94.4, stroke: "#1476D1" },
] as const;

export interface HeroLogo3DProps {
  onRevealComplete?: () => void;
  onAssetError?: () => void;
}

export default function HeroLogo3D({
  onRevealComplete,
  onAssetError,
}: HeroLogo3DProps) {
  function handleFrontAnimationEnd(event: AnimationEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.animationName.includes("logo3dFrontReveal")) {
      onRevealComplete?.();
    }
  }

  return (
    <div className={styles.logo3dStage}>
      <div className={styles.logo3dRig}>
        {/* 3D extruded depth layers behind the 3D logo */}
        <div className={styles.depthLayerBack} aria-hidden="true">
          <Image
            src={LOGO_3D_ASSET_SRC}
            width={581}
            height={649}
            alt=""
            className={styles.logoBaseImg}
          />
        </div>
        <div className={styles.depthLayerMid} aria-hidden="true">
          <Image
            src={LOGO_3D_ASSET_SRC}
            width={581}
            height={649}
            alt=""
            className={styles.logoBaseImg}
          />
        </div>

        {/* 3D logo that reveals as the 3D wireframe finishes drawing */}
        <div
          className={styles.logoFrontPlane}
          onAnimationEnd={handleFrontAnimationEnd}
        >
          <Image
            src={LOGO_3D_ASSET_SRC}
            width={581}
            height={649}
            alt="HackIn 9.0 3D logo"
            priority
            className={styles.logoBaseImg}
            onError={() => onAssetError?.()}
          />
        </div>

        {/* Back extruded wireframe face in 3D space */}
        <svg
          viewBox="-4 -4 76 102"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`${styles.logo3dStrokeOverlay} ${styles.logo3dStrokeBack}`}
          aria-hidden="true"
        >
          <g transform="translate(8, 1.2)">
            {H_PATHS.map((p) => (
              <path
                key={`back-${p.id}`}
                pathLength="1"
                d={p.d}
                stroke={p.stroke}
                strokeWidth="1.2"
                strokeLinejoin="round"
                className={`${styles.strokeDrawPath} ${styles.strokeBackPath} ${styles[p.delayClass]}`}
              />
            ))}
          </g>
        </svg>

        {/* Connecting 3D extrusion edges + front wireframe face */}
        <svg
          viewBox="-4 -4 76 102"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={styles.logo3dStrokeOverlay}
          aria-hidden="true"
        >
          {DEPTH_EDGES.map((edge, idx) => (
            <line
              key={`edge-${idx}`}
              pathLength="1"
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              stroke={edge.stroke}
              strokeWidth="1.2"
              strokeLinecap="round"
              className={`${styles.strokeDrawPath} ${styles.strokeDepthEdge}`}
            />
          ))}
          {H_PATHS.map((p) => (
            <path
              key={`front-${p.id}`}
              pathLength="1"
              d={p.d}
              stroke={p.stroke}
              strokeWidth="1.5"
              strokeLinejoin="round"
              className={`${styles.strokeDrawPath} ${styles[p.delayClass]}`}
            />
          ))}
        </svg>
      </div>

      {/* Soft 3D floor shadow synced with float */}
      <div className={styles.logo3dShadow} aria-hidden="true" />
    </div>
  );
}

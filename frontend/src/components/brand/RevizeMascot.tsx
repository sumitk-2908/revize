import { useId } from "react";

export type MascotState =
    | "celebrating"
    | "default"
    | "thinking"
    | "focused"
    | "confused"
    | "tired";

const stateColors: Record<MascotState, string> = {
    celebrating: "#f4f4f5",
    default: "#efeff1",
    thinking: "#f4f4f5",
    focused: "#ececef",
    confused: "#fdeeed",
    tired: "#efeff1",
};

const stateLabels: Record<MascotState, string> = {
    celebrating: "Revize celebrating mascot",
    default: "Revize mascot",
    thinking: "Revize thinking mascot",
    focused: "Revize focused mascot",
    confused: "Revize confused mascot",
    tired: "Revize tired mascot",
};

export interface RevizeMascotProps {
    state?: MascotState;
    className?: string;
    title?: string;
    decorative?: boolean;
    withBackground?: boolean;
}

/** A scalable Revize keycap mascot (Kibo), styled in Carbon & Vermilion. */
export function RevizeMascot({
    state = "celebrating",
    className = "",
    title,
    decorative = false,
    withBackground = false,
}: RevizeMascotProps) {
    const titleId = useId();
    const label = title ?? stateLabels[state];
    const accent = stateColors[state];

    return (
        <svg
            viewBox="0 0 120 120"
            className={className}
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            role={decorative ? undefined : "img"}
            aria-hidden={decorative || undefined}
            aria-labelledby={decorative ? undefined : titleId}
        >
            {!decorative && <title id={titleId}>{label}</title>}
            {withBackground && <circle cx="60" cy="60" r="58" fill={accent} />}

            {state === "celebrating" && (
                <>
                    <ellipse cx="60" cy="101" rx="32" ry="4.5" fill="#0a0a0c" opacity="0.16" />
                    <g transform="translate(0,-4)">
                        <rect x="21" y="31" width="78" height="66" rx="22" fill="#0a0a0c" />
                        <rect x="21" y="21" width="78" height="68" rx="22" fill="#1e1e22" />
                        <rect x="52" y="90" width="16" height="2.6" rx="1.3" fill="#ee5a2a" opacity="0.85" />
                        <rect x="28" y="26" width="64" height="54" rx="16" fill="#ffffff" />
                        <path d="M33 74 Q60 79 87 74" stroke="#e4e4e7" strokeWidth="2.2" strokeLinecap="round" />
                        <circle cx="80" cy="37" r="7" fill="#ee5a2a" opacity="0.24" />
                        <circle cx="80" cy="37" r="3.8" fill="#ee5a2a" />
                        <circle cx="78.8" cy="35.8" r="1.2" fill="#ffffff" opacity="0.85" />
                        <path d="M41 55 Q47 46 53 55" stroke="#111113" strokeWidth="3.8" strokeLinecap="round" />
                        <path d="M67 55 Q73 46 79 55" stroke="#111113" strokeWidth="3.8" strokeLinecap="round" />
                        <ellipse cx="38.5" cy="61" rx="5" ry="3" fill="#ee5a2a" opacity="0.24" />
                        <ellipse cx="81.5" cy="61" rx="5" ry="3" fill="#ee5a2a" opacity="0.24" />
                        <path d="M50 61 Q60 74 70 61 Z" fill="#111113" />
                        <path d="M55 68.2 Q60 72 65 68.2 Q60 64.5 55 68.2 Z" fill="#ee5a2a" />
                    </g>
                    <path d="M10 19 L14 15 L18 19 L14 23 Z" fill="#ee5a2a" />
                    <rect x="98" y="14" width="5" height="11" rx="2.5" fill="#1e1e22" transform="rotate(28 100.5 19.5)" />
                    <circle cx="107" cy="30" r="3.2" fill="#ee5a2a" />
                    <circle cx="29" cy="11" r="2.8" fill="#64646d" />
                    <rect x="10" y="39" width="4.5" height="9" rx="2.2" fill="#64646d" transform="rotate(-35 12.2 43.5)" />
                </>
            )}

            {state === "default" && (
                <>
                    <ellipse cx="60" cy="100" rx="33" ry="4.8" fill="#0a0a0c" opacity="0.16" />
                    <rect x="21" y="31" width="78" height="66" rx="22" fill="#0a0a0c" />
                    <rect x="21" y="21" width="78" height="68" rx="22" fill="#1e1e22" />
                    <rect x="52" y="90" width="16" height="2.6" rx="1.3" fill="#ee5a2a" opacity="0.85" />
                    <rect x="28" y="26" width="64" height="54" rx="16" fill="#ffffff" />
                    <path d="M33 74 Q60 79 87 74" stroke="#e4e4e7" strokeWidth="2.2" strokeLinecap="round" />
                    <circle cx="80" cy="37" r="6.8" fill="#ee5a2a" opacity="0.22" />
                    <circle cx="80" cy="37" r="3.8" fill="#ee5a2a" />
                    <circle cx="78.8" cy="35.8" r="1.2" fill="#ffffff" opacity="0.8" />
                    <ellipse cx="47" cy="52" rx="4.2" ry="5" fill="#111113" />
                    <circle cx="45.5" cy="50" r="1.5" fill="#ffffff" />
                    <ellipse cx="73" cy="52" rx="4.2" ry="5" fill="#111113" />
                    <circle cx="71.5" cy="50" r="1.5" fill="#ffffff" />
                    <ellipse cx="38.5" cy="60" rx="4.5" ry="2.7" fill="#ee5a2a" opacity="0.18" />
                    <ellipse cx="81.5" cy="60" rx="4.5" ry="2.7" fill="#ee5a2a" opacity="0.18" />
                    <path d="M52 63 Q60 70.5 68 63" stroke="#111113" strokeWidth="3.2" strokeLinecap="round" />
                </>
            )}

            {state === "thinking" && (
                <>
                    <ellipse cx="56" cy="101" rx="32" ry="4.6" fill="#0a0a0c" opacity="0.15" />
                    <g transform="translate(-4,5) rotate(-5 59 62)">
                        <rect x="21" y="31" width="78" height="66" rx="22" fill="#0a0a0c" />
                        <rect x="21" y="21" width="78" height="68" rx="22" fill="#1e1e22" />
                        <rect x="52" y="90" width="16" height="2.6" rx="1.3" fill="#ee5a2a" opacity="0.8" />
                        <rect x="28" y="26" width="64" height="54" rx="16" fill="#ffffff" />
                        <path d="M33 74 Q60 79 87 74" stroke="#e4e4e7" strokeWidth="2.2" strokeLinecap="round" />
                        <circle cx="80" cy="37" r="6.8" fill="#ee5a2a" opacity="0.22" />
                        <circle cx="80" cy="37" r="3.8" fill="#ee5a2a" />
                        <circle cx="78.8" cy="35.8" r="1.2" fill="#ffffff" opacity="0.8" />
                        <ellipse cx="49" cy="49.5" rx="4" ry="4.7" fill="#111113" />
                        <circle cx="50.3" cy="47.7" r="1.4" fill="#ffffff" />
                        <ellipse cx="74" cy="49.5" rx="4" ry="4.7" fill="#111113" />
                        <circle cx="75.3" cy="47.7" r="1.4" fill="#ffffff" />
                        <path d="M42 41.5 Q48 39 53 41.5" stroke="#4f4f56" strokeWidth="2.4" strokeLinecap="round" opacity="0.7" />
                        <path d="M53 65 Q59.5 61.5 66 64.5" stroke="#111113" strokeWidth="3" strokeLinecap="round" />
                    </g>
                    <circle cx="91" cy="26" r="2.8" fill="#ee5a2a" />
                    <circle cx="99" cy="18" r="3.6" fill="#64646d" />
                    <circle cx="107.5" cy="11" r="4.3" fill="#1e1e22" />
                </>
            )}

            {state === "focused" && (
                <>
                    <ellipse cx="60" cy="100" rx="34" ry="4.5" fill="#0a0a0c" opacity="0.18" />
                    <rect x="21" y="34" width="78" height="63" rx="22" fill="#0a0a0c" />
                    <rect x="21" y="29" width="78" height="63" rx="22" fill="#1e1e22" />
                    <rect x="52" y="92.8" width="16" height="2.4" rx="1.2" fill="#ee5a2a" opacity="0.9" />
                    <rect x="28" y="33" width="64" height="52" rx="16" fill="#ffffff" />
                    <path d="M33 79 Q60 83 87 79" stroke="#e4e4e7" strokeWidth="2.2" strokeLinecap="round" />
                    <circle cx="80" cy="43.5" r="6.6" fill="#ee5a2a" opacity="0.22" />
                    <circle cx="80" cy="43.5" r="3.6" fill="#ee5a2a" />
                    <circle cx="78.9" cy="42.4" r="1.1" fill="#ffffff" />
                    <rect x="41" y="56" width="12" height="6.6" rx="3.3" fill="#111113" />
                    <rect x="67" y="56" width="12" height="6.6" rx="3.3" fill="#111113" />
                    <path d="M40 50.5 L53 53" stroke="#1e1e22" strokeWidth="2.8" strokeLinecap="round" />
                    <path d="M80 50.5 L67 53" stroke="#1e1e22" strokeWidth="2.8" strokeLinecap="round" />
                    <path d="M53.5 71 L66.5 71" stroke="#111113" strokeWidth="3" strokeLinecap="round" />
                </>
            )}

            {state === "confused" && (
                <>
                    <ellipse cx="56" cy="101" rx="32" ry="4.6" fill="#0a0a0c" opacity="0.15" />
                    <g transform="translate(-4,5) rotate(6 58 62)">
                        <rect x="21" y="31" width="78" height="66" rx="22" fill="#0a0a0c" />
                        <rect x="21" y="21" width="78" height="68" rx="22" fill="#1e1e22" />
                        <rect x="52" y="90" width="16" height="2.6" rx="1.3" fill="#ee5a2a" opacity="0.8" />
                        <rect x="28" y="26" width="64" height="54" rx="16" fill="#ffffff" />
                        <path d="M33 74 Q60 79 87 74" stroke="#e4e4e7" strokeWidth="2.2" strokeLinecap="round" />
                        <circle cx="80" cy="37" r="6.8" fill="#c23b0d" opacity="0.22" />
                        <circle cx="80" cy="37" r="3.8" fill="#c23b0d" />
                        <circle cx="78.8" cy="35.8" r="1.2" fill="#ffffff" opacity="0.85" />
                        <circle cx="46" cy="54" r="3.5" fill="#111113" />
                        <circle cx="44.8" cy="52.8" r="1.2" fill="#ffffff" />
                        <ellipse cx="72" cy="52" rx="4.6" ry="5.6" fill="#111113" />
                        <circle cx="70.5" cy="50" r="1.6" fill="#ffffff" />
                        <path d="M65 43 Q72 38.5 78 43.5" stroke="#c23b0d" strokeWidth="2.6" strokeLinecap="round" />
                        <path d="M51 66 Q55.5 63 60 66 Q64.5 69 69 66" stroke="#111113" strokeWidth="3" strokeLinecap="round" />
                    </g>
                    <path d="M94 17.5 C94 11 105.5 11 105.5 18 C105.5 22.5 99.8 23.8 99.8 28" stroke="#ee5a2a" strokeWidth="4.2" strokeLinecap="round" />
                    <circle cx="99.8" cy="35" r="2.4" fill="#ee5a2a" />
                </>
            )}

            {state === "tired" && (
                <>
                    <ellipse cx="56" cy="101" rx="33" ry="4.6" fill="#0a0a0c" opacity="0.14" />
                    <g transform="translate(-4,5)">
                        <rect x="21" y="33" width="78" height="64" rx="22" fill="#18181b" />
                        <rect x="21" y="27" width="78" height="64" rx="22" fill="#2d2d34" />
                        <rect x="52" y="90" width="16" height="2.4" rx="1.2" fill="#8f8f9c" opacity="0.55" />
                        <rect x="28" y="31" width="64" height="52" rx="16" fill="#f4f4f5" />
                        <path d="M33 77 Q60 81 87 77" stroke="#d4d4d8" strokeWidth="2.2" strokeLinecap="round" />
                        <circle cx="80" cy="42" r="3.4" fill="#8f8f9c" opacity="0.75" />
                        <path d="M41 56 Q47 62.5 53 56" stroke="#3f3f46" strokeWidth="3.2" strokeLinecap="round" />
                        <path d="M67 56 Q73 62.5 79 56" stroke="#3f3f46" strokeWidth="3.2" strokeLinecap="round" />
                        <ellipse cx="39" cy="62.5" rx="4.2" ry="2.3" fill="#ee5a2a" opacity="0.15" />
                        <ellipse cx="81" cy="62.5" rx="4.2" ry="2.3" fill="#ee5a2a" opacity="0.15" />
                        <ellipse cx="60" cy="68" rx="4.2" ry="2.2" fill="#4f4f56" />
                    </g>
                    <path d="M89 24 L97 24 L89 31 L97 31" stroke="#64646d" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />
                    <path d="M98 11 L108.5 11 L98 20 L108.5 20" stroke="#64646d" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                </>
            )}
        </svg>
    );
}

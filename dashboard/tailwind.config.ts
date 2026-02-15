import type { Config } from "tailwindcss";

const config: Config = {
    content: [
        "./app/**/*.{js,ts,jsx,tsx,mdx}",
        "./components/**/*.{js,ts,jsx,tsx,mdx}",
    ],
    theme: {
        extend: {
            fontFamily: {
                sans: ["var(--font-inter)"],
                mono: ["var(--font-space-mono)"],
                display: ["var(--font-archivo)"],
            },
            colors: {
                orange: "var(--color-orange)",
                black: "var(--color-black)",
                white: "var(--color-white)",
                bg: "var(--color-bg)",
                grid: "var(--color-grid)",
                green: "var(--color-green)",
                red: "var(--color-red)",
            },
        },
    },
    plugins: [],
};
export default config;

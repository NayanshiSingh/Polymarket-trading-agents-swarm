import { useRef, useEffect, useState } from "react";

export const StatCard = ({ label, value, subValue, trend, flash }: {
    label: string,
    value: string,
    subValue?: string,
    trend?: "up" | "down" | "neutral",
    flash?: "up" | "down" | null
}) => {
    const [animKey, setAnimKey] = useState(0);
    const prevValue = useRef(value);

    useEffect(() => {
        if (prevValue.current !== value) {
            setAnimKey(k => k + 1);
            prevValue.current = value;
        }
    }, [value]);

    return (
        <div className={`bg-white brutalist-border p-4 flex flex-col justify-between h-full hover:shadow-[4px_4px_0px_#000] transition-shadow ${flash === "up" ? "price-flash-up" : flash === "down" ? "price-flash-down" : ""}`}>
            <span className="font-mono text-xs uppercase text-gray-500 tracking-wider disabled-text">{label}</span>
            <div>
                <div key={animKey} className="text-3xl font-bold tracking-tighter leading-none number-tick">
                    {value}
                </div>
                {subValue && <div className="text-sm font-mono text-gray-400 mt-1">{subValue}</div>}
            </div>
            {trend && (
                <div className={`mt-2 font-mono text-xs ${trend === "up" ? "text-[#00D166]" : trend === "down" ? "text-[#FF3333]" : "text-gray-500"}`}>
                    {trend === "up" ? "▲" : trend === "down" ? "▼" : "•"} TREND
                </div>
            )}
        </div>
    );
};

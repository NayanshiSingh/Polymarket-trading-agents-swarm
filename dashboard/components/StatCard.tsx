export const StatCard = ({ label, value, subValue, trend }: { label: string, value: string, subValue?: string, trend?: "up" | "down" | "neutral" }) => (
    <div className="bg-white brutalist-border p-4 flex flex-col justify-between h-full hover:shadow-[4px_4px_0px_#000] transition-shadow">
        <span className="font-mono text-xs uppercase text-gray-500 tracking-wider disabled-text">{label}</span>
        <div>
            <div className="text-3xl font-bold tracking-tighter leading-none">{value}</div>
            {subValue && <div className="text-sm font-mono text-gray-400 mt-1">{subValue}</div>}
        </div>
        {trend && (
            <div className={`mt-2 font-mono text-xs ${trend === "up" ? "text-[#00D166]" : trend === "down" ? "text-[#FF3333]" : "text-gray-500"}`}>
                {trend === "up" ? "▲" : trend === "down" ? "▼" : "•"} TREND
            </div>
        )}
    </div>
);

import { NextResponse } from "next/server";
import { exec } from "child_process";
import path from "path";

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { action, params } = body;

        let command = "";
        const projectRoot = path.resolve(process.cwd(), "..");
        // projectRoot should point to /home/nayanshi/money-making-machine if dashboard is in /dashboard

        // Construct command based on action
        switch (action) {
            case "scan":
                command = `npx tsx src/index.ts scan`;
                break;
            case "traders":
                command = `npx tsx src/index.ts traders`;
                break;
            case "research":
                if (!params?.conditionId) throw new Error("Missing conditionId");
                command = `npx tsx src/index.ts research-condition "${params.conditionId}"`;
                break;
            case "invest":
                if (!params?.conditionId || !params?.amount || !params?.outcome) {
                    throw new Error("Missing invest params");
                }
                command = `npx tsx src/index.ts invest-condition "${params.conditionId}" ${params.amount} "${params.outcome}"`;
                break;
            case "yolo":
                // Full pipeline: Scan + Traders + Auto-Invest 5 deals @ $50
                command = `npx tsx src/index.ts full 5 50`;
                break;
            default:
                return NextResponse.json({ error: "Invalid action" }, { status: 400 });
        }

        console.log(`🚀 Executing: ${command}`);

        // Execute command
        // We strictly use exec here for simplicity in this demo. 
        // In production, we'd use spawn for streaming logs, but for now we look at server logs.
        const promise = new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
            exec(command, { cwd: projectRoot }, (error, stdout, stderr) => {
                if (error) {
                    console.error(`❌ Execution error: ${error.message}`);
                    // Don't reject, just return error in output
                    resolve({ stdout, stderr: error.message + "\n" + stderr });
                } else {
                    resolve({ stdout, stderr });
                }
            });
        });

        const result = await promise;

        if (result.stderr.includes("Error") || result.stderr.includes("Fatal error") || result.stderr.includes("Safety Block") || result.stderr.includes("Investment failed")) {
            return NextResponse.json({
                success: false,
                output: result.stdout,
                error: result.stderr
            }, { status: 400 });
        }

        return NextResponse.json({
            success: true,
            output: result.stdout,
            error: null
        });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}

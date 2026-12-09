import esbuild from "esbuild";
await esbuild.build({ entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs", target: "es2022", outfile: "main.js", external: ["obsidian"], logLevel: "info" });

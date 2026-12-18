import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import os from "node:os";
import QRCode from "qrcode";

function mobileQrPlugin() {
  return {
    name: "chipher-mobile-qr",
    configureServer(server) {
      server.httpServer?.once("listening", async () => {
        const address = server.httpServer.address();
        const port = typeof address === "object" && address ? address.port : server.config.server.port;
        const interfaces = Object.values(os.networkInterfaces()).flat();
        const lanAddress = interfaces.find(
          (network) => network && network.family === "IPv4" && !network.internal && !network.address.startsWith("169.254.")
        )?.address;

        if (!lanAddress) {
          console.log("\nCHiPER mobile QR unavailable: no LAN IPv4 address was found.");
          return;
        }

        const url = `http://${lanAddress}:${port}`;
        console.log(`\nScan to open CHiPER on a phone connected to this network: ${url}`);
        console.log(await QRCode.toString(url, { type: "terminal", small: true }));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), mobileQrPlugin()],
  server: {
    host: "0.0.0.0",
  },
});

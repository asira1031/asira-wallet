import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects(){return[{source:"/:path*",has:[{type:"host" as const,value:"manny-pay.com"}],destination:"https://www.manny-pay.com/:path*",permanent:true}];},
};

export default nextConfig;

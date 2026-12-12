/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  webpack(config, { buildId, webpack }) {
    // All compilers must use the same release ID, even in separate build workers.
    config.plugins.push(new webpack.DefinePlugin({
      "process.env.AIRCHECK_BUILD_ID": JSON.stringify(buildId),
    }));
    return config;
  },
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;

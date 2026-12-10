/** @type {import('next').NextConfig} */
const config={
  outputFileTracingIncludes:{
    '/api/smartscan/crowd':[
      './node_modules/.cache/soldkicks-shoe-presence/v1/config.json',
      './node_modules/.cache/soldkicks-shoe-presence/v1/preprocessor_config.json',
      './node_modules/.cache/soldkicks-shoe-presence/v1/onnx/model.onnx',
      // The native binding loads this shared library by soname; JS tracing alone
      // follows only the .node binding and misses its ELF dependency.
      './node_modules/onnxruntime-node/bin/napi-v3/linux/*/libonnxruntime.so.1*',
      './node_modules/onnxruntime-node/bin/napi-v3/linux/*/libonnxruntime_providers_shared.so',
    ],
  },
  outputFileTracingExcludes:process.env.VERCEL==='1'?{
    '/api/smartscan/crowd':[
      './node_modules/onnxruntime-node/bin/napi-v3/darwin/**/*',
      './node_modules/onnxruntime-node/bin/napi-v3/win32/**/*',
    ],
  }:{},
};
export default config;

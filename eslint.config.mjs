import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

const config = [{ ignores: ['public/smartscan-models/**'] }, ...nextVitals, ...nextTypeScript];

export default config;

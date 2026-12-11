const path = require('path');
const Html = require('html-webpack-plugin');
const Copy = require('copy-webpack-plugin');
const Zip = require('zip-webpack-plugin');
const { BannerPlugin } = require('webpack');
module.exports = (_, argv) => ({
  mode: argv.mode || 'development',
  devtool: false,
  entry: { index: './src/widgets/index.tsx', 'index-sandbox': './src/widgets/index.tsx', queue: './src/widgets/queue.tsx', 'queue-sandbox': './src/widgets/queue.tsx' },
  output: { path: path.resolve(__dirname, 'dist'), filename: '[name].js', clean: true, publicPath: '' },
  resolve: { extensions: ['.tsx', '.ts', '.js'] },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: 'ts-loader' }] },
  plugins: [new BannerPlugin({ banner: ({ chunk }) => chunk.name.endsWith('-sandbox') ? '' : 'const IMPORT_META=import.meta;', raw: true }), new Html({ inject: false, templateContent: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><script>const name=new URLSearchParams(location.search).get('widgetName')||'index';if(['index','queue'].includes(name)){const s=document.createElement('script');s.type='module';s.src=name+'-sandbox.js';document.body.appendChild(s);}</script></body></html>` }), new Copy({ patterns: [{ from: 'public' }, { from: 'README.md', to: '' }] }), ...(argv.mode === 'production' ? [new Zip({ path: '..', filename: 'PluginZip.zip' })] : [])],
  devServer: { port: Number(process.env.PORT || 18765), hot: true, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'baggage, sentry-trace' } },
  performance: { hints: false }
});

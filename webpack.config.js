const path = require('path');

module.exports = (_env, argv = {}) => {
  const mode = argv.mode || (process.env.NODE_ENV === 'development' ? 'development' : 'production');
  return {
    mode,
    entry: './src/init.ts',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'dist_BeautySelectorAddon.js',
    },
    devtool: mode === 'development' ? 'source-map' : false,
    target: 'web',
    module: {
      rules: [
        {test: /\.(ts|tsx)$/i, loader: 'ts-loader', exclude: /node_modules/},
        {test: /\.(eot|svg|ttf|woff|woff2|png|jpg|gif)$/i, type: 'asset'},
        {test: /ImageInflate\.wasm$/, type: 'asset/inline'},
        {resourceQuery: /inlineText/, type: 'asset/source'},
      ],
    },
    resolve: {extensions: ['.tsx', '.ts', '.jsx', '.js', '...']},
  };
};

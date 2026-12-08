// query-string 6 and 7 (React Navigation 5 and 6) load decode-uri-component with
// `require()` and call what they get. The releases of decode-uri-component without
// known vulnerabilities are ES modules, so `require()` gives an object with the
// function on `default`. metro.config.js hands query-string this file instead.
const decodeUriComponent = require('decode-uri-component');

module.exports = decodeUriComponent.default ?? decodeUriComponent;

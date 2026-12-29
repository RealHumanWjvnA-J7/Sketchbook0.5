'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const siteRoot = path.join(root, 'site');
const projectName = 'Sketchbook0.5';
const projectRoot = path.join(siteRoot, 'projects', projectName);

// Build the static Sketchbook app beneath the hub's /projects/Sketchbook0.5/ path.
fs.rmSync(projectRoot, { recursive: true, force: true });
fs.mkdirSync(path.join(projectRoot, 'build'), { recursive: true });
fs.mkdirSync(path.join(projectRoot, 'build', 'assets'), { recursive: true });

fs.copyFileSync(path.join(root, 'index.html'), path.join(projectRoot, 'index.html'));
fs.copyFileSync(path.join(root, 'favicon.ico'), path.join(projectRoot, 'favicon.ico'));
fs.copyFileSync(
	path.join(root, 'build', 'sketchbook.min.js'),
	path.join(projectRoot, 'build', 'sketchbook.min.js')
);
fs.cpSync(
	path.join(root, 'build', 'assets'),
	path.join(projectRoot, 'build', 'assets'),
	{ recursive: true }
);

console.log('Prepared Firebase site at ' + path.relative(root, projectRoot));

// FPC (external/fpc-web, built output vendored from the fpc-web project) at /projects/fpc-web/.
const fpcSource = path.join(root, 'external', 'fpc-web');
const fpcRoot = path.join(siteRoot, 'projects', 'fpc-web');
if (fs.existsSync(path.join(fpcSource, 'index.html'))) {
	fs.rmSync(fpcRoot, { recursive: true, force: true });
	fs.cpSync(fpcSource, fpcRoot, { recursive: true });
	console.log('Prepared Firebase site at ' + path.relative(root, fpcRoot));
} else {
	console.warn('FPC output missing at ' + path.relative(root, fpcSource) + ' — skipping fpc-web.');
}

// Unofficial community mod page for Project C.A.R.L. (external/carl-community-mod) at /projects/carl-community-mod/.
const carlSource = path.join(root, 'external', 'carl-community-mod');
const carlRoot = path.join(siteRoot, 'projects', 'carl-community-mod');
if (fs.existsSync(path.join(carlSource, 'index.html'))) {
	fs.rmSync(carlRoot, { recursive: true, force: true });
	fs.cpSync(carlSource, carlRoot, { recursive: true });
	console.log('Prepared Firebase site at ' + path.relative(root, carlRoot));
} else {
	console.warn('Mod page missing at ' + path.relative(root, carlSource) + ' — skipping carl-community-mod.');
}

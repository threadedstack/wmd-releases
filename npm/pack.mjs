#!/usr/bin/env node
// Makes the npm packages of one wmd release from that release's files (the assets of a release of
// threadedstack/wmd-releases, as scripts/release.sh writes them), and nothing else:
//
//   node npm/pack.mjs --assets DIR --tag vX.Y.Z --commit SHA --out DIR [--node-package no]
//
//   @threadedstack/wmd-darwin-arm64   bin/ wmd wmdd wmd-run wmd-relay wmd-exe-stub wmd-fixtures-gen bootlock.sh
//                                     bin/guest/arm64/ vm.wasm Image Image-4k initramfs.cpio.gz features config, what runs arm64 containers on the unk
//                                     kernel where Node 24 is (D-733): unk-kernel.wasm unk-host.tar.gz unk-upper.kwsparse.gz, the
//                                     compiler cache of `wmd build` (X11): wmd-ccwrap-linux-arm64 wmd-ccshim-linux-arm64
//                                     ccache-linux-arm64 ccache-LICENSE.txt ccache-SOURCE.txt ccache-source.tar.xz, and the
//                                     license and source of the guest's GPL programs (D-705): gpl-LICENSE.txt gpl-SOURCE.txt
//                                     gpl-source.tar.xz
//                                     (os darwin, cpu arm64: npm installs it only on a Mac with Apple silicon)
//   @threadedstack/wmd-linux-arm64, -linux-x64, -linux-arm64-musl, -linux-x64-musl
//                                     the same programs from the release's wmd-linux-<arch>[-musl].tar.gz (bin/);
//                                     guest/amd64/ (vm.wasm bzImage initramfs.cpio.gz features config) on x64,
//                                     guest/arm64/ on arm64 (with the three unk files above) (os linux, cpu, libc glibc or musl: npm installs one); each with its
//                                     chip's compiler cache files and the three gpl-* files. They hold the guest's GPL programs
//                                     (the kernel, busybox, crun, vm.wasm) and a stock ccache (GPL-3.0-or-later), so a platform
//                                     package's license is PLATFORM_LICENSE below; @threadedstack/wmd stays MIT.
//   @threadedstack/wmd                the wmd, wmdd and wmd-relay commands and a small API (npm/wmd), which find the
//                                     programs in the platform package, its optional dependency of the same version
//   @threadedstack/wmd-web            the browser host: the wmd-web tgz's files (src/, export-page/, guest/arm64/ with the three
//                                     gpl-* files and the unk kernel unk-kernel.wasm and unk-kernel.config, guest/arm64/unk-boot/
//                                     with the page's fast boot (D-713: boot.json, snapshot.json and the bundle and snapshot they name,
//                                     made with that kernel) and the layered root's (D-715: snapshot-slots.json, the slot snapshot and the
//                                     template of the upper disk it names, made on the same kernel), unk/ with the page's zstd decoder (D-710, D-762), RELEASE.json), plus wmdpack.wasm (when the release has it), page/sw.js and relay/*.ts
//                                     from the release, and src/edge/pins.gen.js: the pins of the next package's files. It holds the
//                                     guest's GPL programs, so its license is WEB_LICENSE below (no ccache).
//   @threadedstack/wmd-node           node's files for the browser (X5): the web tgz's edge-site/ files (the own runtime, Edge.js's
//                                     node core, wmd-edge's shim, their notices) at the paths the pins name. The page fetches them
//                                     from npm by hash (web/src/edge); nobody installs this package. Its pins are written here by
//                                     the release's own web/scripts/edge-pins.mjs, from the bytes that go into the package. A web
//                                     tgz without edge-site/, or --node-package no (npm.yml: the name is not on npm yet), makes
//                                     neither the package nor the pins: node then runs in the guest.
//
// The license of the GPL programs the guest folder holds (D-705): every guest folder has gpl-LICENSE.txt, gpl-SOURCE.txt and gpl-source.tar.xz, the
// same bytes as the release's files, and gpl-SOURCE.txt names the release's two kernel source files (the guest's kernel and the unk kernel's, D-710) and the issues of the releases repository, where the
// written offer (GNU GPL version 2, section 3(b)) says to ask: a package without them, or with another offer, is not made.
//
// Every package has the release's version (the tag without the v). Every file taken from DIR is checked against
// DIR/SHA256SUMS.txt first. --out gets one npm tarball per package (npm pack) and packages.json: name, version, file,
// sha256 and size of each, in the order to publish them (the platform package first: @threadedstack/wmd depends on it).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCOPE = '@threadedstack'
const REPO = 'https://github.com/threadedstack/wmd-releases'
const PROGRAMS = ['wmd', 'wmdd', 'wmd-run', 'wmd-relay', 'wmd-exe-stub', 'wmd-fixtures-gen', 'bootlock.sh']
// the compiler cache's programs and license files of one guest chip (scripts/release.sh CC_FILES)
const ccFiles = (garch) => [`wmd-ccwrap-linux-${garch}`, `wmd-ccshim-linux-${garch}`, `ccache-linux-${garch}`,
  'ccache-LICENSE.txt', 'ccache-SOURCE.txt', 'ccache-source.tar.xz']
// the license of the guest's GPL programs and their source or the written offer of it (scripts/gpl-source.sh, scripts/release.sh GPL_FILES)
const gplFiles = ['gpl-LICENSE.txt', 'gpl-SOURCE.txt', 'gpl-source.tar.xz']
// the unk kernel and the page's zstd decoder, in the web package (D-710, D-762): the kernel's two files are release files, the decoder is only in the web tgz
// and the SMP kernel (D-882): the arm64 kernel with more than one CPU, two more release files; the arm64 platform packages hold the wasm in bin/guest/arm64/
const UNK_SMP = ['unk-kernel-smp.wasm', 'unk-kernel-smp.config']
const UNK_KERNEL = ['unk-kernel.wasm', 'unk-kernel.config', ...UNK_SMP]
// and what an installed wmd runs arm64 containers on the unk kernel with (D-733): that kernel, the folder of the engine's Node host in one tarball (the engine unpacks it) and
// the template of the containers' writable disk; the arm64 platform packages hold them in bin/guest/arm64/ next to the initramfs the kernel boots, byte for byte the release's files
const UNK_ENGINE = ['unk-kernel.wasm', 'unk-host.tar.gz', 'unk-upper.kwsparse.gz']
const UNK_ZSTD_FILES = ['zstd.wasm', 'zstd.LICENSE', 'zstd.SOURCE']
// what the page fills a boot snapshot's slots with (web/src/host/unk-layers.js MAX_LAYER_DISKS, SLOT_BYTES, UPPER_BYTES): the slot snapshot must have been made with the same ones
const SLOT_LAYERS = 15
const SLOT_BYTES = 2 * 2 ** 30
const SLOT_UPPER_BYTES = 2 ** 43 // UPPER_BYTES: the upper disk's size, 8 TiB (a write runs to the browser's quota)
const GUEST_ARM64 = ['vm.wasm', 'Image', 'Image-4k', 'initramfs.cpio.gz', 'features', 'config', ...UNK_ENGINE, 'unk-kernel-smp.wasm', ...ccFiles('arm64'), ...gplFiles]
// the amd64 guest folder has the same three unk files, with the amd64 kernel as unk-kernel.wasm (D-845: the release's unk-kernel-amd64.wasm)
const GUEST_AMD64 = ['vm.wasm', 'bzImage', 'initramfs.cpio.gz', 'features', 'config', ...UNK_ENGINE, ...ccFiles('amd64'), ...gplFiles]
// SPDX expressions of the packages that hold the guest: wmd's MIT code; the kernel (GPL-2.0-only with the Linux-syscall-note), busybox (GPL-2.0-only), crun and
// vm.wasm (GPL-2.0-or-later); and in a platform package the stock ccache (GPL-3.0-or-later). The libraries a static program holds (musl, glibc, libseccomp,
// libcap, json-c, ccache's) are named in gpl-SOURCE.txt and ccache-SOURCE.txt.
const GPL2 = 'GPL-2.0-only AND GPL-2.0-only WITH Linux-syscall-note AND GPL-2.0-or-later'
const PLATFORM_LICENSE = `MIT AND ${GPL2} AND GPL-3.0-or-later`
const WEB_LICENSE = `MIT AND ${GPL2}`
// the platform packages, in publish order. from: 'assets' takes the bare release files; a file name takes bin/ out of
// that tarball (garch: the guest folder under bin/guest). libc: what npm's "libc" field checks on Linux.
const PLATFORMS = [
  { name: 'darwin-arm64', os: 'darwin', cpu: 'arm64', garch: 'arm64', from: 'assets', label: 'macOS on Apple silicon', where: 'a Mac with Apple silicon' },
  { name: 'linux-arm64', os: 'linux', cpu: 'arm64', garch: 'arm64', libc: 'glibc', from: 'wmd-linux-arm64.tar.gz', label: 'Linux arm64 (glibc)', where: 'an arm64 Linux with glibc' },
  { name: 'linux-x64', os: 'linux', cpu: 'x64', garch: 'amd64', libc: 'glibc', from: 'wmd-linux-x64.tar.gz', label: 'Linux x64 (glibc)', where: 'an x64 Linux with glibc' },
  { name: 'linux-arm64-musl', os: 'linux', cpu: 'arm64', garch: 'arm64', libc: 'musl', from: 'wmd-linux-arm64-musl.tar.gz', label: 'Linux arm64 (musl, e.g. Alpine)', where: 'an arm64 Linux with musl' },
  { name: 'linux-x64-musl', os: 'linux', cpu: 'x64', garch: 'amd64', libc: 'musl', from: 'wmd-linux-x64-musl.tar.gz', label: 'Linux x64 (musl, e.g. Alpine)', where: 'an x64 Linux with musl' },
]
const COMMANDS = ['wmd', 'wmdd', 'wmd-relay']
// the relay's files in web/relay (the folder also holds deploy files and notes)
const RELAY = ['control.ts', 'engine.ts', 'hosted.ts', 'keys.ts', 'logfile.ts', 'local-tls.ts', 'lock.ts', 'main.ts',
  'policy.ts', 'relay.ts', 'token.ts', 'v1.ts', 'wisp.ts']

const fail = (m) => {
  console.error(`npm-pack: ${m}`)
  process.exit(1)
}
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')

function args(argv) {
  const want = ['--assets', '--tag', '--commit', '--out']
  const may = ['--node-package']
  const a = {}
  for (let i = 0; i < argv.length; i += 2) {
    if (!want.includes(argv[i]) && !may.includes(argv[i])) fail(`unknown argument ${argv[i]} (wants ${want.join(' ')}, takes ${may.join(' ')})`)
    if (!argv[i + 1]) fail(`${argv[i]} needs a value`)
    a[argv[i]] = argv[i + 1]
  }
  for (const w of want) if (!a[w]) fail(`${w} is required`)
  if (!['yes', 'no'].includes(a['--node-package'] ?? 'yes')) fail(`--node-package ${a['--node-package']} is not yes or no`)
  return a
}

const a = args(process.argv.slice(2))
const assets = resolve(a['--assets'])
const out = resolve(a['--out'])
const tag = a['--tag']
if (!/^v\d+\.\d+\.\d+$/.test(tag)) fail(`--tag ${tag} is not vX.Y.Z`)
if (!/^[0-9a-f]{40}$/.test(a['--commit'])) fail(`--commit ${a['--commit']} is not a full commit sha`)
const version = tag.slice(1)
const commit = a['--commit']

const sums = new Map()
const sumsFile = join(assets, 'SHA256SUMS.txt')
if (!existsSync(sumsFile)) fail(`${sumsFile} is missing`)
for (const line of readFileSync(sumsFile, 'utf8').split('\n').filter(Boolean)) {
  const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line)
  if (!m) fail(`SHA256SUMS.txt has a line that is not "<sha256>  <file>": ${line}`)
  sums.set(m[2], m[1])
}
/** The path of release file name, checked against SHA256SUMS.txt. */
function asset(name) {
  const f = join(assets, name)
  if (!sums.has(name)) fail(`SHA256SUMS.txt does not list ${name}`)
  if (!existsSync(f)) fail(`${name} is missing from ${assets}`)
  if (sha(f) !== sums.get(name)) fail(`${name} does not match SHA256SUMS.txt`)
  return f
}
const webTgz = [...sums.keys()].find((n) => /^wmd-web-\d+\.\d+\.\d+\.tgz$/.test(n)) ?? fail('the release has no wmd-web-<version>.tgz')
const webSrc = `wmd-web-src-${version}.tar.gz`

// The GPL files (D-705). Every package that holds the guest holds the release's three gpl-* files, byte for byte, so the offer is one; the offer names the
// kernel's source file of this release (a release file of its own, in no package: about 130 MiB) and the issues of the releases repository, and has no
// address of a person.
// two kernels (D-710): the guest's Linux (Image, Image-4k, bzImage) and the unk kernel's (unk-kernel.wasm in the web package); one source file each
const kernelSrcs = [...sums.keys()].filter((n) => /^linux-\d+\.\d+(\.\d+)?-source\.tar\.xz$/.test(n)).sort()
if (kernelSrcs.length !== 2) fail(`the release has ${kernelSrcs.length} linux-<version>-source.tar.xz files, not 2 (the source trees of the guest's kernel and of the unk kernel's, which gpl-SOURCE.txt names)`)
const gplBytes = Object.fromEntries(gplFiles.map((g) => [g, readFileSync(asset(g))]))
{
  const text = gplBytes['gpl-SOURCE.txt'].toString('utf8')
  const need = [
    ...kernelSrcs.map((k) => [`the kernel's source file ${k} of ${tag}`, `/releases/download/${tag}/${k}`]),
    ['the unk kernel, unk-kernel.wasm', 'unk-kernel.wasm'],
    [`gpl-source.tar.xz of ${tag}`, `/releases/download/${tag}/gpl-source.tar.xz`],
    ['the issues of the releases repository, where to ask for the source', '/issues'],
    ['the written offer (GNU GPL version 2, section 3(b))', '3(b)'],
  ]
  for (const [what, needle] of need) if (!text.includes(needle)) fail(`gpl-SOURCE.txt does not name ${what}`)
  if (text.replaceAll(`${SCOPE}/`, '').includes('@')) fail('gpl-SOURCE.txt has an @ (an address of a person?)')
}
const sameGpl = (where, dir) => {
  for (const g of gplFiles) if (!readFileSync(join(dir, g)).equals(gplBytes[g])) fail(`${where}: ${g} is not the release's ${g}`)
}
// the unk kernel's files in an arm64 guest folder are the release's, byte for byte
const sameUnk = (where, dir, garch) => {
  for (const f of garch === 'arm64' ? [...UNK_ENGINE, 'unk-kernel-smp.wasm'] : UNK_ENGINE) {
    const rel = garch === 'amd64' && f === 'unk-kernel.wasm' ? 'unk-kernel-amd64.wasm' : f
    if (!readFileSync(join(dir, f)).equals(readFileSync(asset(rel)))) fail(`${where}: ${f} is not the release's ${rel}`)
  }
}

if (existsSync(out) && readdirSync(out).length) fail(`${out} is not empty`)
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'wmd-npm-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))

const common = {
  version,
  license: 'MIT',
  homepage: REPO,
  repository: { type: 'git', url: `git+${REPO}.git` },
}
const meta = { tag, commit }
const writeJson = (f, o) => writeFileSync(f, `${JSON.stringify(o, null, 2)}\n`)

// the platform packages
const plats = []
for (const p of PLATFORMS) {
  const dir = join(work, `wmd-${p.name}`)
  const guest = p.garch === 'amd64' ? GUEST_AMD64 : GUEST_ARM64
  mkdirSync(join(dir, 'bin/guest', p.garch), { recursive: true })
  if (p.from === 'assets') {
    // the Mac build: bare release files
    for (const f of PROGRAMS) cpSync(asset(f), join(dir, 'bin', f))
    for (const g of guest) cpSync(asset(g), join(dir, 'bin/guest', p.garch, g))
  } else {
    // a Linux build: a tarball with bin/ and bin/guest/<garch>/
    const x = join(work, `x-${p.name}`)
    mkdirSync(x)
    execFileSync('tar', ['-xzf', asset(p.from), '-C', x])
    for (const f of PROGRAMS) if (!existsSync(join(x, 'bin', f))) fail(`${p.from} has no bin/${f}`)
    for (const g of guest) if (!existsSync(join(x, 'bin/guest', p.garch, g))) fail(`${p.from} has no bin/guest/${p.garch}/${g}`)
    for (const f of PROGRAMS) cpSync(join(x, 'bin', f), join(dir, 'bin', f))
    for (const g of guest) cpSync(join(x, 'bin/guest', p.garch, g), join(dir, 'bin/guest', p.garch, g))
  }
  sameGpl(p.from === 'assets' ? 'the Mac files' : p.from, join(dir, 'bin/guest', p.garch))
  sameUnk(p.from === 'assets' ? 'the Mac files' : p.from, join(dir, 'bin/guest', p.garch), p.garch)
  for (const f of PROGRAMS) chmodSync(join(dir, 'bin', f), 0o755)
  for (const g of guest) chmodSync(join(dir, 'bin/guest', p.garch, g), 0o644)
  const pkgName = `${SCOPE}/wmd-${p.name}`
  writeJson(join(dir, 'package.json'), {
    name: pkgName,
    ...common,
    license: PLATFORM_LICENSE,
    description: `wmd ${version} for ${p.label}: the programs and the ${p.garch} guest (used by ${SCOPE}/wmd)`,
    wmd: meta,
    os: [p.os],
    cpu: [p.cpu],
    ...(p.libc ? { libc: [p.libc] } : {}),
    files: ['bin'],
    preferUnplugged: true,
  })
  writeFileSync(join(dir, 'README.md'), `# ${pkgName}

The ${p.label} build of wmd ${version} (commit \`${commit}\`): \`bin/\` holds ${PROGRAMS.slice(0, -1).join(', ')} and
${PROGRAMS.at(-1)}, and \`bin/guest/${p.garch}/\` the guest. Install
[${SCOPE}/wmd](https://www.npmjs.com/package/${SCOPE}/wmd) instead: it picks this package on ${p.where}.
The files are the ones of [release ${tag}](${REPO}/releases/tag/${tag}), byte for byte. wmd's own code is MIT licensed. The guest in \`bin/guest/${p.garch}/\` is free
software under the GNU General Public License: ${p.garch === 'amd64' ? 'the kernel \`bzImage\`' : 'the kernels \`Image\` and \`Image-4k\`'} (GPL-2.0-only with the Linux-syscall-note),
busybox (GPL-2.0-only) and crun (GPL-2.0-or-later), both in \`initramfs.cpio.gz\`, and \`vm.wasm\` (GPL-2.0-or-later). \`gpl-LICENSE.txt\` says which license each has;
\`gpl-SOURCE.txt\` and \`gpl-source.tar.xz\` next to it are their source (all but the kernels' own trees) and the written offer of the source; the kernels' trees (this
guest's and the unk kernel's, for the browser) are the files ${kernelSrcs.map((k) => `[${k}](${REPO}/releases/download/${tag}/${k})`).join(' and ')} of the release. To ask for any
source, open an issue at ${REPO}/issues.
\`bin/guest/${p.garch}/ccache-linux-${p.garch}\` is a stock ccache (GPL-3.0-or-later) that \`wmd build\` runs: its license and source are \`ccache-LICENSE.txt\`,
\`ccache-SOURCE.txt\` and \`ccache-source.tar.xz\` next to it.${p.os === 'darwin' ? ' The programs are not signed with a\nDeveloper ID and not notarized.' : ''}${p.garch === 'arm64' ? `
With Node 24 or newer wmd runs containers of arm64 images on the unk Linux kernel (\`unk-kernel.wasm\`, GPL-2.0-only with the Linux-syscall-note and GPL-2.0-or-later, source in
\`gpl-source.tar.xz\` and the kernel trees named above), hosted by Node: \`unk-host.tar.gz\` is its host folder (MIT) and
\`unk-upper.kwsparse.gz\` the template of a container's writable disk. Without Node 24 the emulator runs them; \`docker info\` says which machine runs, and why.` : ''}
`)
  plats.push(dir)
}

// the launcher
const cli = join(work, 'wmd')
cpSync(join(HERE, 'wmd'), cli, { recursive: true })
for (const c of COMMANDS) chmodSync(join(cli, 'bin', `${c}.js`), 0o755)
writeJson(join(cli, 'package.json'), {
  name: `${SCOPE}/wmd`,
  ...common,
  description: 'wmd: a Docker Engine API compatible daemon and CLI that runs Linux containers in WebAssembly',
  wmd: meta,
  type: 'module',
  exports: { '.': { types: './index.d.ts', default: './index.js' }, './package.json': './package.json' },
  types: './index.d.ts',
  bin: Object.fromEntries(COMMANDS.map((c) => [c, `bin/${c}.js`])),
  files: ['index.js', 'index.d.ts', 'bin'],
  engines: { node: '>=18' },
  optionalDependencies: Object.fromEntries(PLATFORMS.map((p) => [`${SCOPE}/wmd-${p.name}`, version])),
})

// the browser package
const web = join(work, 'wmd-web')
execFileSync('tar', ['-xzf', asset(webTgz), '-C', work])
renameSync(join(work, 'package'), web)
// F4a: the web tgz holds regular files and folders only. A hard link makes a file of one folder hold the bytes of a file of another (edge-site/own/x.js is
// src/boot.js), a symlink points out of the package: both are refused, anywhere in the tgz (tar made the hard link a second name of one file: nlink above 1).
{
  const walkLinks = (d) => {
    for (const n of readdirSync(d)) {
      const f = join(d, n)
      const st = lstatSync(f)
      const rel = f.slice(web.length + 1)
      if (st.isSymbolicLink()) fail(`${webTgz} holds a symlink (${rel}); the web package has regular files only`)
      else if (st.isDirectory()) walkLinks(f)
      else if (st.isFile() && st.nlink > 1) fail(`${webTgz} holds a hard link (${rel}, ${st.nlink} names of one file); the web package has regular files only`)
    }
  }
  walkLinks(web)
}
// the web package's guest folder has the same three files as the platform packages (scripts/web-release.py requires them in the tgz)
for (const g of gplFiles) if (!existsSync(join(web, 'guest/arm64', g))) fail(`${webTgz} has no guest/arm64/${g}`)
sameGpl(webTgz, join(web, 'guest/arm64'))
// the unk kernel and the page's zstd decoder (D-710, D-762): the kernel is the release's file, byte for byte; unk/ holds exactly the decoder, its license and its source note
for (const f of UNK_KERNEL) {
  if (!existsSync(join(web, 'guest/arm64', f))) fail(`${webTgz} has no guest/arm64/${f}`)
  if (!readFileSync(join(web, 'guest/arm64', f)).equals(readFileSync(asset(f)))) fail(`${webTgz}: guest/arm64/${f} is not the release's ${f}`)
}
for (const f of UNK_ZSTD_FILES) if (!existsSync(join(web, 'unk', f))) fail(`${webTgz} has no unk/${f} (the page's zstd decoder)`)
{
  const have = readdirSync(join(web, 'unk'))
  const extra = have.filter((f) => !UNK_ZSTD_FILES.includes(f))
  if (extra.length) fail(`${webTgz}: unk/ holds ${extra.join(', ')}, which are not the zstd decoder's files`)
}
// src/workers.json lists every file wmd-web starts a Worker from, as package paths, the kernel Worker (src/host/kernel/worker.js) among them: a site that copies
// the files by that list must find each one in the package
{
  const f = join(web, 'src/workers.json')
  if (!existsSync(f)) fail(`${webTgz} has no src/workers.json`)
  let listed
  try {
    listed = JSON.parse(readFileSync(f, 'utf8'))
  } catch (e) {
    fail(`${webTgz}: src/workers.json: ${e.message}`)
  }
  if (!Array.isArray(listed) || !listed.every((x) => typeof x === 'string')) fail(`${webTgz}: src/workers.json is not a list of paths`)
  if (!listed.includes('src/host/kernel/worker.js')) fail(`${webTgz}: src/workers.json does not list src/host/kernel/worker.js, the kernel Worker the unk page starts`)
  const gone = listed.filter((p) => !existsSync(join(web, p)))
  if (gone.length) fail(`${webTgz}: src/workers.json lists ${gone.join(', ')}, which are no files of the package`)
}
// the page's fast boot (D-713) and the layered root's snapshot (D-715): guest/arm64/unk-boot/ holds boot.json, snapshot.json, snapshot-slots.json and the bundle, the snapshot,
// the slot snapshot and the upper's template they name, hash-named, the gzip (D-721) and the zstd (D-740) of both snapshots, and nothing else; the bundle
// holds the release's kernel and initramfs, the snapshot was taken on that kernel: each json file records the kernel's sha256 (boot.json also the initramfs's), which must
// be the release's own files' (a snapshot of another build of the kernel does not restore)
{
  const dir = join(web, 'guest/arm64/unk-boot')
  const bad = (m) => fail(`${webTgz}: guest/arm64/unk-boot: ${m}`)
  if (!existsSync(dir)) bad('is missing (the page\'s fast boot)')
  const json = (n) => {
    if (!existsSync(join(dir, n))) bad(`${n} is missing`)
    try {
      return JSON.parse(readFileSync(join(dir, n), 'utf8'))
    } catch (e) {
      return bad(`${n}: ${e.message}`)
    }
  }
  const kernelSha = sha(asset('unk-kernel.wasm'))
  const initrdSha = sha(asset('initramfs.cpio.gz'))
  const boot = json('boot.json')
  const snap = json('snapshot.json')
  const named = (doc, key, pat, shaKey) => {
    const name = doc[key]
    const m = typeof name === 'string' ? name.match(pat) : null
    if (!m) bad(`${key} ${JSON.stringify(name)} is not a hash-named file`)
    if (!existsSync(join(dir, name))) bad(`${name} is missing`)
    const h = sha(join(dir, name))
    if (h !== doc[shaKey] || !h.startsWith(m[1])) bad(`${name} is not the file its json describes (sha256 ${h.slice(0, 16)})`)
    if (statSync(join(dir, name)).size !== doc.bytes) bad(`${name} has another size than its json says`)
    if (doc.kernelSha256 !== kernelSha) bad(`${name}: kernelSha256 ${String(doc.kernelSha256).slice(0, 16)} is not the release's unk-kernel.wasm (${kernelSha.slice(0, 16)})`)
  }
  named(boot, 'file', /^wmd-boot-([0-9a-f]{16})\.wasm$/, 'sha256')
  named(snap, 'snapshot', /^wmd-snap-([0-9a-f]{16})\.kwsnap$/, 'snapshotSha256')
  // the bundle and the snapshot come from one initramfs recipe: the release's initramfs without the files of `drop` (scripts/unk/cpio.mjs BROWSER_DROP; the check
  // of that recipe is scripts/unk/boot-check.mjs, which the release's unk-boot part runs)
  if (!Array.isArray(boot.drop) || boot.drop.length === 0 || !boot.drop.every((x) => typeof x === 'string' && x)) bad('boot.json: drop is not the list of files the bundle\'s initramfs leaves out of initramfs.cpio.gz')
  if (JSON.stringify(snap.drop) !== JSON.stringify(boot.drop)) bad(`snapshot.json: drop ${JSON.stringify(snap.drop)} is not boot.json's ${JSON.stringify(boot.drop)}: one initramfs recipe for both`)
  if (snap.initrdSha256 !== initrdSha) bad(`snapshot.json: initrdSha256 ${String(snap.initrdSha256).slice(0, 16)} is not the release's initramfs.cpio.gz (${initrdSha.slice(0, 16)}): the snapshot was taken from another initramfs`)
  if (boot.initrdSha256 !== initrdSha) bad(`boot.json: initrdSha256 ${String(boot.initrdSha256).slice(0, 16)} is not the release's initramfs.cpio.gz (${initrdSha.slice(0, 16)})`)
  if (readFileSync(join(dir, snap.snapshot)).subarray(0, 8).toString('latin1') !== 'KWSNAP1\n') bad(`${snap.snapshot} is not a kernel snapshot (KWSNAP1)`)
  // the layered root's files (D-715): the snapshot of the machine with the 15 layer slots and the upper's, and the template the upper disk starts as, made on the same
  // kernel and initramfs; the slot sizes are the page's (web/src/host/unk-layers.js), the template's disk the size snapshot-slots.json says
  const slots = json('snapshot-slots.json')
  named(slots, 'snapshot', /^wmd-snap-slots-([0-9a-f]{16})\.kwsnap$/, 'snapshotSha256')
  if (slots.layers !== true) bad(`snapshot-slots.json: layers is ${JSON.stringify(slots.layers)}, not true`)
  if (JSON.stringify(slots.drop) !== JSON.stringify(boot.drop)) bad(`snapshot-slots.json: drop ${JSON.stringify(slots.drop)} is not boot.json's ${JSON.stringify(boot.drop)}: one initramfs recipe for all`)
  if (slots.initrdSha256 !== initrdSha) bad(`snapshot-slots.json: initrdSha256 ${String(slots.initrdSha256).slice(0, 16)} is not the release's initramfs.cpio.gz (${initrdSha.slice(0, 16)}): the snapshot was taken from another initramfs`)
  if (slots.kernel !== null) bad(`snapshot-slots.json: kernel ${JSON.stringify(slots.kernel)} is a copy of the kernel: the release has the kernel already`)
  if (readFileSync(join(dir, slots.snapshot)).subarray(0, 8).toString('latin1') !== 'KWSNAP1\n') bad(`${slots.snapshot} is not a kernel snapshot (KWSNAP1)`)
  if (slots.slots?.layers !== SLOT_LAYERS || slots.slots?.layerBytes !== SLOT_BYTES || slots.slots?.upperBytes !== SLOT_UPPER_BYTES) {
    bad(`snapshot-slots.json: slots ${JSON.stringify(slots.slots)} are not the page's ${SLOT_LAYERS} layer slots of ${SLOT_BYTES} bytes and an upper disk of ${SLOT_UPPER_BYTES} bytes (web/src/host/unk-layers.js)`)
  }
  const up = slots.upper ?? {}
  const um = typeof up.file === 'string' ? up.file.match(/^wmd-upper-([0-9a-f]{16})\.kwsparse\.gz$/) : null
  if (!um) bad(`snapshot-slots.json: upper.file ${JSON.stringify(up.file)} is not a hash-named file`)
  if (!existsSync(join(dir, up.file))) bad(`${up.file} is missing`)
  const uh = sha(join(dir, up.file))
  if (uh !== up.sha256 || !uh.startsWith(um[1])) bad(`${up.file} is not the file its json describes (sha256 ${uh.slice(0, 16)})`)
  if (statSync(join(dir, up.file)).size !== up.bytes) bad(`${up.file} has another size than its json says`)
  // an installed wmd starts its containers' writable disks from the same template (the release's unk-upper.kwsparse.gz, D-733)
  if (!readFileSync(join(dir, up.file)).equals(readFileSync(asset('unk-upper.kwsparse.gz')))) bad(`${up.file} is not the release's unk-upper.kwsparse.gz`)
  {
    // a kwsparse image: "KWSPARS1", u64 size, u32 block size, u32 count, count u64 block indices, the blocks (web/src/host/kernel/kwsparse.js), gzipped
    let raw
    try {
      raw = gunzipSync(readFileSync(join(dir, up.file)))
    } catch (e) {
      bad(`${up.file} is not a gzip file: ${e.message}`)
    }
    if (raw.length < 24 || raw.subarray(0, 8).toString('latin1') !== 'KWSPARS1') bad(`${up.file} is not a kwsparse image`)
    const disk = Number(raw.readBigUInt64LE(8))
    const block = raw.readUInt32LE(16)
    const count = raw.readUInt32LE(20)
    if (block === 0 || disk % block || raw.length !== 24 + 8 * count + count * block) bad(`${up.file} is not a kwsparse image (size ${disk}, block size ${block}, ${count} blocks in ${raw.length} bytes)`)
    if (disk !== up.diskBytes) bad(`${up.file} holds a disk of ${disk} bytes, snapshot-slots.json says ${up.diskBytes}`)
  }
  // the gzip (D-721) and the zstd (D-740) of both snapshots and of the kernel (scripts/web-release.py derives them): each inflates, or decodes, to exactly the file next to it
  for (const [plain, base] of [[join(dir, snap.snapshot), join(dir, snap.snapshot)], [join(dir, slots.snapshot), join(dir, slots.snapshot)], [join(web, 'guest/arm64/unk-kernel.wasm'), join(web, 'guest/arm64/unk-kernel.wasm')]]) {
    for (const [ext, what, unpack] of [['gz', 'gzip', gunzipSync], ['zst', 'zstd', zstdDecompressSync]]) {
      const zipped = `${base}.${ext}`
      if (!existsSync(zipped)) bad(`${zipped.slice(web.length + 1)} is missing (the ${what} of ${plain.slice(web.length + 1)})`)
      let raw
      try {
        raw = unpack(readFileSync(zipped))
      } catch (e) {
        bad(`${zipped.slice(web.length + 1)} is not a ${what} file: ${e.message}`)
      }
      if (!raw.equals(readFileSync(plain))) bad(`${zipped.slice(web.length + 1)} is not the ${what} of ${plain.slice(web.length + 1)}`)
    }
  }
  // the zstd of the boot bundle (D-743): the page boots it without a snapshot, the fastest first visit on a link of 100 Mbit/s and below
  {
    const zipped = join(dir, `${boot.file}.zst`)
    if (!existsSync(zipped)) bad(`${zipped.slice(web.length + 1)} is missing (the zstd of ${boot.file})`)
    let raw
    try {
      raw = zstdDecompressSync(readFileSync(zipped))
    } catch (e) {
      bad(`${zipped.slice(web.length + 1)} is not a zstd file: ${e.message}`)
    }
    if (!raw.equals(readFileSync(join(dir, boot.file)))) bad(`${zipped.slice(web.length + 1)} is not the zstd of ${boot.file}`)
  }
  // the SMP machine's files (D-884, make unk-boot-smp): boot-smp.json, snapshot-smp.json and the bundle and snapshot they name, made on unk-kernel-smp.wasm, each with its zstd, and
  // the SMP kernel's zstd; all of them or none (the page then has the one-CPU machine only)
  const smpFiles = []
  if (existsSync(join(dir, 'boot-smp.json')) || existsSync(join(dir, 'snapshot-smp.json'))) {
    const smpSha = sha(asset('unk-kernel-smp.wasm'))
    const check = (doc, key, pat, shaKey, n) => {
      const name = doc[key]
      const m = typeof name === 'string' ? name.match(pat) : null
      if (!m) bad(`${n}: ${key} ${JSON.stringify(name)} is not a hash-named file`)
      if (!existsSync(join(dir, name))) bad(`${name} is missing`)
      const h = sha(join(dir, name))
      if (h !== doc[shaKey] || !h.startsWith(m[1])) bad(`${name} is not the file ${n} describes (sha256 ${h.slice(0, 16)})`)
      if (statSync(join(dir, name)).size !== doc.bytes) bad(`${name} has another size than ${n} says`)
      if (doc.kernelSha256 !== smpSha) bad(`${name}: kernelSha256 ${String(doc.kernelSha256).slice(0, 16)} is not the release's unk-kernel-smp.wasm (${smpSha.slice(0, 16)})`)
      if (doc.initrdSha256 !== initrdSha) bad(`${n}: initrdSha256 is not the release's initramfs.cpio.gz`)
      const zipped = join(dir, `${name}.zst`)
      if (!existsSync(zipped)) bad(`${zipped.slice(web.length + 1)} is missing (the zstd of ${name})`)
      let raw
      try {
        raw = zstdDecompressSync(readFileSync(zipped))
      } catch (e) {
        bad(`${zipped.slice(web.length + 1)} is not a zstd file: ${e.message}`)
      }
      if (!raw.equals(readFileSync(join(dir, name)))) bad(`${zipped.slice(web.length + 1)} is not the zstd of ${name}`)
      smpFiles.push(name, `${name}.zst`)
    }
    const bootSmp = json('boot-smp.json')
    const snapSmp = json('snapshot-smp.json')
    check(bootSmp, 'file', /^wmd-boot-([0-9a-f]{16})\.wasm$/, 'sha256', 'boot-smp.json')
    check(snapSmp, 'snapshot', /^wmd-snap-smp-([0-9a-f]{16})\.kwsnap$/, 'snapshotSha256', 'snapshot-smp.json')
    if (!(Number.isInteger(snapSmp.cpus) && snapSmp.cpus >= 2 && snapSmp.cpus <= 16)) bad(`snapshot-smp.json: cpus ${snapSmp.cpus} is not the snapshot machine's CPU count`)
    const kz = join(web, 'guest/arm64/unk-kernel-smp.wasm.zst')
    if (!existsSync(kz)) bad('guest/arm64/unk-kernel-smp.wasm.zst is missing (the zstd of the SMP kernel)')
    if (!zstdDecompressSync(readFileSync(kz)).equals(readFileSync(join(web, 'guest/arm64/unk-kernel-smp.wasm')))) bad('guest/arm64/unk-kernel-smp.wasm.zst is not the zstd of unk-kernel-smp.wasm')
    smpFiles.push('boot-smp.json', 'snapshot-smp.json')
  } else if (existsSync(join(web, 'guest/arm64/unk-kernel-smp.wasm.zst'))) bad('guest/arm64/unk-kernel-smp.wasm.zst without boot-smp.json')
  const have = readdirSync(dir).sort()
  const want = ['boot.json', boot.file, `${boot.file}.zst`, 'snapshot-slots.json', 'snapshot.json', slots.snapshot, `${slots.snapshot}.gz`, `${slots.snapshot}.zst`, up.file, snap.snapshot, `${snap.snapshot}.gz`, `${snap.snapshot}.zst`, ...smpFiles].sort()
  if (have.join() !== want.join()) bad(`holds ${have.join(', ')}, not ${want.join(', ')}`)
}
const srcDir = join(work, 'websrc')
mkdirSync(srcDir)
execFileSync('tar', ['-xzf', asset(webSrc), '-C', srcDir])
const srcWeb = join(srcDir, `wmd-web-src-${version}`, 'web')
mkdirSync(join(web, 'relay'))
for (const f of RELAY) {
  if (!existsSync(join(srcWeb, 'relay', f))) fail(`${webSrc} has no web/relay/${f}`)
  cpSync(join(srcWeb, 'relay', f), join(web, 'relay', f))
}
mkdirSync(join(web, 'page'))
cpSync(join(srcWeb, 'page/sw.js'), join(web, 'page/sw.js'))
// a release made with --wmdpack none has no converter
const hasPack = sums.has('wmdpack.wasm')
if (hasPack) cpSync(asset('wmdpack.wasm'), join(web, 'wmdpack.wasm'))
if (!existsSync(join(web, 'src/edge/frame-code.gen.js'))) fail(`${webTgz} has no src/edge/frame-code.gen.js (the sandboxed frame's code, made by web/scripts/build-frame-code.mjs; scripts/web-release.py adds it)`)

// F4b: text that names a folder of this machine: this run's folders as spelled and as the file system resolves them (a temp folder can be a link: /var -> /private/var),
// the home folder, a /Users/<name>/ or /home/<name>/ path, and a Windows drive path (C:\ or C:/)
const real = (p) => {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}
const machinePaths = [...new Set([work, assets, real(work), real(assets), tmpdir(), real(tmpdir()), homedir(), real(homedir())])].filter((p) => p.length > 5 && p !== '/')
const namesThisMachine = (text) => machinePaths.some((p) => text.includes(p)) || /\/(Users|home)\/[^/\s'"]+\//.test(text) || /(^|[^A-Za-z0-9])[A-Za-z]:[\\/]/.test(text)
{
  // the decoder is built on a runner or a Mac (guest/unk/Dockerfile): no text file of it names a folder of that machine
  const walkText = (d) => {
    for (const n of readdirSync(d)) {
      const f = join(d, n)
      if (lstatSync(f).isDirectory()) walkText(f)
      else if (!f.endsWith('.wasm') && namesThisMachine(readFileSync(f, 'latin1'))) fail(`${webTgz}: unk/${f.slice(join(web, 'unk').length + 1)} names a folder of this machine`)
    }
  }
  walkText(join(web, 'unk'))
}
// the engine's host folder (D-733): the tarball of the release holds what its MANIFEST.txt lists (wmd's host script, its links and the kernel host's modules), regular
// files and folders under their own names, and none of its text names a folder of this machine
{
  const hx = join(work, 'unk-host')
  mkdirSync(hx)
  const bad = (m) => fail(`unk-host.tar.gz: ${m}`)
  const names = execFileSync('tar', ['-tzf', asset('unk-host.tar.gz')], { encoding: 'utf8' }).split('\n').filter(Boolean)
  for (const n of names) if (n.startsWith('/') || n.split('/').some((x) => x === '..')) bad(`${n} is outside its folder`)
  execFileSync('tar', ['-xzf', asset('unk-host.tar.gz'), '-C', hx])
  const have = []
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const f = join(d, n)
      const st = lstatSync(f)
      if (st.isDirectory()) walk(f)
      else if (st.isFile()) have.push(f.slice(hx.length + 1))
      else bad(`${f.slice(hx.length + 1)} is not a regular file`)
    }
  }
  walk(hx)
  for (const f of ['host.mjs', 'unk-link.js', 'kernel-node.mjs', 'kernel-node-worker.mjs', 'file-disk.mjs', 'kernel/kernel.js', 'MANIFEST.txt']) if (!have.includes(f)) bad(`has no ${f}`)
  const listed = new Set(['MANIFEST.txt'])
  for (const line of readFileSync(join(hx, 'MANIFEST.txt'), 'utf8').split('\n').filter(Boolean)) {
    const m = line.match(/^([0-9a-f]{64}) {2}(\d+) {2}([A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*)$/)
    if (!m || m[3].split('/').some((x) => x === '.' || x === '..')) bad(`MANIFEST.txt has a line that is not "<sha256>  <bytes>  <name>": ${line.slice(0, 80)}`)
    const f = join(hx, m[3])
    if (!existsSync(f) || sha(f) !== m[1] || statSync(f).size !== Number(m[2])) bad(`${m[3]} is missing or does not match MANIFEST.txt`)
    listed.add(m[3])
  }
  const extra = have.filter((f) => !listed.has(f))
  if (extra.length) bad(`holds ${extra.join(', ')}, which MANIFEST.txt does not list`)
  for (const f of have) if (namesThisMachine(readFileSync(join(hx, f), 'latin1'))) bad(`${f} names a folder of this machine`)
}

// node's files for the browser (X5)
const NODE = `${SCOPE}/wmd-node`
const pinsOut = join(web, 'src/edge/pins.gen.js')
if (existsSync(pinsOut)) fail(`${webTgz} already has src/edge/pins.gen.js (the pins are written here, from the files of this release)`)
const site = join(web, 'edge-site')
let node = null
if (existsSync(site) && a['--node-package'] !== 'no') {
  const gen = join(srcWeb, 'scripts/edge-pins.mjs')
  if (!existsSync(gen)) fail(`${webSrc} has no web/scripts/edge-pins.mjs (it writes the pins of node's files)`)
  // every file of edge-site/, by its bytes: a pin finds its file by sha256 and size, whatever folder it is in
  const have = []
  const walk = (d) => {
    for (const n of readdirSync(d).sort()) {
      const f = join(d, n)
      const st = lstatSync(f)
      if (st.isDirectory()) walk(f)
      else if (st.isFile()) have.push({ file: f, sha256: sha(f), size: st.size })
      else fail(`${webTgz}: edge-site holds ${f.slice(site.length + 1)}, which is not a regular file`)
    }
  }
  walk(site)
  try {
    execFileSync(process.execPath, [gen, '--build', join(site, 'own'), '--core', join(site, 'wasm/edgejs.wasm'), '--core-notices', join(site, 'wasm/NOTICES.txt'),
      '--linux', join(site, 'wasm/linux.cjs'), ...(existsSync(join(site, 'wasm/linux.py')) ? ['--linux-py', join(site, 'wasm/linux.py')] : []), '--package', NODE, '--version', version, '--out', pinsOut], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    fail(`web/scripts/edge-pins.mjs failed on the edge-site files of ${webTgz}: ${String(e.stderr || e.message).replaceAll(work, '').trim().slice(-400)}`)
  }
  const text = readFileSync(pinsOut, 'utf8')
  if (namesThisMachine(text)) fail('src/edge/pins.gen.js names a folder of this machine')
  const pins = await import(pathToFileURL(pinsOut).href)
  const pk = pins.EDGE_PACKAGE
  if (!pk || pk.name !== NODE || pk.version !== version) fail(`src/edge/pins.gen.js names ${JSON.stringify(pk)}, not ${NODE}@${version}`)
  if (!Array.isArray(pins.EDGE_PINS) || !pins.EDGE_PINS.length) fail('src/edge/pins.gen.js has no pins')
  node = join(work, 'wmd-node')
  const paths = []
  for (const p of pins.EDGE_PINS) {
    const ok = typeof p.path === 'string' && /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(p.path) && !p.path.split('/').some((x) => x === '.' || x === '..')
    if (!ok) fail(`src/edge/pins.gen.js has a pin whose path is not a plain relative path: ${JSON.stringify(p.path)}`)
    if (['package.json', 'README.md'].includes(p.path) || paths.includes(p.path)) fail(`src/edge/pins.gen.js pins ${p.path} twice or over a file of the package`)
    const from = have.find((h) => h.sha256 === p.sha256 && h.size === p.size)
    if (!from) fail(`edge-site of ${webTgz} has no file with the sha256 and size of the pin ${p.path}`)
    mkdirSync(dirname(join(node, p.path)), { recursive: true })
    cpSync(from.file, join(node, p.path))
    chmodSync(join(node, p.path), 0o644)
    paths.push(p.path)
  }
  writeJson(join(node, 'package.json'), {
    name: NODE,
    ...common,
    license: 'SEE LICENSE IN README.md',
    description: `wmd ${version}: node's files for the browser (fetched by ${SCOPE}/wmd-web, checked by hash)`,
    wmd: meta,
    exports: { './*': './*', './package.json': './package.json' },
    files: paths,
  })
  writeFileSync(join(node, 'README.md'), `# ${NODE}

The files \`${SCOPE}/wmd-web\` ${version} needs to run a container's \`node\` on the browser's own engine (wmd commit
\`${commit}\`). You do not install this package and you do not serve it. The page fetches it from the npm registry on first
use, accepts each file only when it has the sha256 and size pinned inside \`${SCOPE}/wmd-web\` ${version}, and keeps it in
the browser's cache. An app that wants its own copy serves this folder and passes its address:
\`bootWmd({ edge: { base: '<address of this folder>' } })\`.

${paths.map((p) => `- \`${p}\``).join('\n')}

## Licences

wmd's own code in these files is MIT. They are built from other projects, each under its own licence; the texts are in
this package: \`NOTICES.txt\` (the crates of the runtime, \`wmd_browser_bg.wasm\` and \`wmd_browser.js\`),
\`edgejs.NOTICES.txt\` (Edge.js's node core \`edgejs.wasm\`: Edge.js, node and what node bundles) and \`acorn/LICENSE\`.
`)
}
const webPkg = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8'))
writeJson(join(web, 'package.json'), {
  name: `${SCOPE}/wmd-web`,
  ...common,
  license: WEB_LICENSE,
  description: webPkg.description,
  wmd: { ...meta, web: webPkg.version },
  type: 'module',
  main: './src/boot.js',
  exports: {
    ...webPkg.exports,
    '.': './src/boot.js',
    './src/*': './src/*',
    './relay/*': './relay/*',
    './page/sw.js': './page/sw.js',
    './export-page/*': './export-page/*',
    './guest/*': './guest/*',
    './unk/*': './unk/*',
    ...(hasPack ? { './wmdpack.wasm': './wmdpack.wasm' } : {}),
    './RELEASE.json': './RELEASE.json',
    './package.json': './package.json',
  },
  files: ['src', 'relay', 'page', 'export-page', 'guest', 'unk', ...(hasPack ? ['wmdpack.wasm'] : []), 'RELEASE.json'],
})

// pack, in publish order
const made = []
// (node's files before the web package, whose pins name them)
for (const dir of [...plats, ...(node ? [node] : []), web, cli]) {
  const [r] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }))
  const f = join(out, r.filename)
  made.push({ name: r.name, version: r.version, file: r.filename, sha256: sha(f), bytes: r.size, unpacked: r.unpackedSize, files: r.entryCount })
  console.log(`npm-pack: ${r.name}@${r.version}: ${r.filename}, ${r.entryCount} files, ${r.size} bytes (${r.unpackedSize} unpacked)`)
}
writeJson(join(out, 'packages.json'), made)

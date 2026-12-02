/** The programs a platform package carries. */
export declare const PROGRAMS: readonly string[]
/** wmd's version (the release tag without the v). */
export declare const version: string
/** The full commit this release was built from. */
export declare const commit: string
/** The guest architecture of this machine's cpu (x64 is amd64). */
export declare function hostGuestArch(arch?: string): 'arm64' | 'amd64'
/** The C library of this Linux; null on another os. */
export declare function hostLibc(
  platform?: string,
  getReport?: () => { header?: { glibcVersionRuntime?: string } } | null,
): 'glibc' | 'musl' | null
/** The platform package's name, e.g. @threadedstack/wmd-darwin-arm64 or @threadedstack/wmd-linux-x64-musl. */
export declare function platformPackage(platform?: string, arch?: string, libc?: 'glibc' | 'musl' | null): string
/** The bin folder of this machine's platform package (or of the given platform's). */
export declare function binDir(platform?: string, arch?: string, libc?: 'glibc' | 'musl' | null): string
/** The environment the launcher gives a program: env, with WMD_NODE set to the node that runs the launcher when that is Node 24 or newer and env has no WMD_NODE (it runs containers of arm64 images). */
export declare function childEnv(env?: NodeJS.ProcessEnv, nodeVersion?: string, execPath?: string): NodeJS.ProcessEnv
/** The path of one program (wmd, wmdd, wmd-run, wmd-relay, wmd-exe-stub, wmd-fixtures-gen, bootlock.sh). */
export declare function binPath(name?: string): string
/** The guest files folder of arch (default: this cpu's): arm64 has Image, Image-4k and the files of the unk kernel (unk-kernel.wasm, unk-host.tar.gz, unk-upper.kwsparse.gz), amd64 has bzImage. */
export declare function guestDir(arch?: string): string

#!/bin/bash
# Build single-threaded cjxl / djxl for WebAssembly.
# GitHub Pages cannot send COOP / COEP headers, so there is no threaded variant.
# libjxl uses bundled third_party sources, plus a static giflib for GIF input.
# The build has no pthread support; the runtime passes --num_threads=0.
#
# Usage: scripts/build-cjxl-wasm.sh [libjxl tag]
#   scripts/build-cjxl-wasm.sh            # latest release, or LIBJXL_TAG
#   scripts/build-cjxl-wasm.sh v0.13.0
# Requires git, curl, python3 and emsdk (installed into the local work directory).
set -euo pipefail

project_dir="$( cd "$( dirname "$0" )/.." && pwd )"
work_dir="$project_dir/.build-cjxl-wasm"
tag="${1:-${LIBJXL_TAG:-}}"
giflib_version=5.2.2
emsdk_version=7.0.1

if [ "$#" -gt 1 ]; then
	echo "Usage: $0 [libjxl tag]" >&2
	exit 1
fi

mkdir -p "$work_dir"
cd "$work_dir"

if [ ! -x venv/bin/cmake ]; then

	python3 -m venv venv
	venv/bin/pip install -q cmake ninja

fi

export PATH="$work_dir/venv/bin:$PATH"

if [ -z "$tag" ]; then

	tag="$( curl -fsSL https://api.github.com/repos/libjxl/libjxl/releases/latest | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])' )"

fi

echo "libjxl $tag → WebAssembly"

if [ ! -d "libjxl-$tag" ]; then

	git clone -q --depth 1 --branch "$tag" --recurse-submodules --shallow-submodules https://github.com/libjxl/libjxl.git "libjxl-$tag"

fi

if [ ! -d "giflib-$giflib_version" ]; then

	curl -fsSL -o giflib.tar.gz "https://sourceforge.net/projects/giflib/files/giflib-$giflib_version.tar.gz/download"
	tar -xzf giflib.tar.gz

fi

emsdk_dir="$work_dir/emsdk"
if [ ! -d "$emsdk_dir" ]; then

	git clone -q https://github.com/emscripten-core/emsdk.git "$emsdk_dir"

fi

cd "$emsdk_dir"
./emsdk install "$emsdk_version"
./emsdk activate "$emsdk_version"
source ./emsdk_env.sh
cd "$work_dir"

build_giflib() {
	local gif_dir="$1"
	shift
	rm -rf "$gif_dir"
	mkdir -p "$gif_dir/include" "$gif_dir/lib" "$gif_dir/obj"

	for source in dgif_lib egif_lib gifalloc gif_err gif_font gif_hash openbsd-reallocarray; do

		emcc -c -O2 "$@" -o "$gif_dir/obj/$source.o" "giflib-$giflib_version/$source.c"

	done

	emar rcs "$gif_dir/lib/libgif.a" "$gif_dir"/obj/*.o
	cp "giflib-$giflib_version/gif_lib.h" "$gif_dir/include/"
}

common_cmake_args=(
	-DCMAKE_BUILD_TYPE=Release
	-DCMAKE_C_FLAGS=-msimd128
	-DCMAKE_CXX_FLAGS=-msimd128
	-DBUILD_SHARED_LIBS=OFF
	-DBUILD_TESTING=OFF
	-DJPEGXL_ENABLE_TOOLS=ON
	-DJPEGXL_STATIC=ON
	-DJPEGXL_ENABLE_DEVTOOLS=OFF
	-DJPEGXL_ENABLE_BENCHMARK=OFF
	-DJPEGXL_ENABLE_EXAMPLES=OFF
	-DJPEGXL_ENABLE_MANPAGES=OFF
	-DJPEGXL_ENABLE_DOXYGEN=OFF
	-DJPEGXL_ENABLE_JNI=OFF
	-DJPEGXL_ENABLE_PLUGINS=OFF
	-DJPEGXL_ENABLE_OPENEXR=OFF
	-DJPEGXL_ENABLE_SJPEG=OFF
	-DJPEGXL_ENABLE_JPEGLI=ON
	-DJPEGXL_BUNDLE_LIBPNG=ON
	-DJPEGXL_ENABLE_SKCMS=ON
	'-DCMAKE_EXE_LINKER_FLAGS=-sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sENVIRONMENT=web,worker,node -sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=callMain,FS'
)

build_libjxl() {
	local build_dir="$1"
	local gif_dir="$2"
	local wasm_threads="$3"
	rm -rf "$build_dir"

	emcmake cmake -S "libjxl-$tag" -B "$build_dir" -G Ninja \
		"${common_cmake_args[@]}" \
		"-DJPEGXL_ENABLE_WASM_THREADS=$wasm_threads" \
		"-DGIF_INCLUDE_DIR=$gif_dir/include" \
		"-DGIF_LIBRARY=$gif_dir/lib/libgif.a"

	cmake --build "$build_dir" --target cjxl djxl
}

gif_dir="$work_dir/giflib-wasm"
build_giflib "$gif_dir"

build_dir="$work_dir/build-$tag"
build_libjxl "$build_dir" "$gif_dir" OFF

out_dir="$project_dir/vendor/cjxl/wasm"
mkdir -p "$out_dir"
cp "$build_dir/tools/cjxl.js" "$out_dir/cjxl.mjs"
cp "$build_dir/tools/cjxl.wasm" "$out_dir/cjxl.wasm"
cp "$build_dir/tools/djxl.js" "$out_dir/djxl.mjs"
cp "$build_dir/tools/djxl.wasm" "$out_dir/djxl.wasm"

echo "--- $out_dir"
cd "$project_dir"
node --input-type=module -e "import createModule from './vendor/cjxl/wasm/cjxl.mjs'; const module = await createModule(); console.log( module.callMain( [ '--version' ] ) );"

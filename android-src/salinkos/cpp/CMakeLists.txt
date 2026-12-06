# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# SA LINK OS native engine (see salinkos.c). Built by the Android app's Gradle build.
cmake_minimum_required(VERSION 3.18)
project(salinkos C CXX)

# The engine, plus .7z unpacking with the public-domain 7-Zip C code in lzma/
set(LZMA_SRC
  lzma/7zAlloc.c lzma/7zArcIn.c lzma/7zBuf.c lzma/7zCrc.c lzma/7zCrcOpt.c lzma/7zDec.c lzma/7zFile.c
  lzma/7zStream.c lzma/Alloc.c lzma/Bcj2.c lzma/Bra.c lzma/Bra86.c lzma/BraIA64.c lzma/CpuArch.c
  lzma/Delta.c lzma/Lzma2Dec.c lzma/LzmaDec.c lzma/Ppmd7.c lzma/Ppmd7Dec.c)
add_library(salinkos SHARED salinkos.c vk.c ai.c unpack7z.c ${LZMA_SRC})
target_compile_definitions(salinkos PRIVATE Z7_ST)
target_include_directories(salinkos PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_options(salinkos PRIVATE -O2)
set_source_files_properties(salinkos.c vk.c ai.c unpack7z.c PROPERTIES COMPILE_OPTIONS "-Wall")
target_link_libraries(salinkos GLESv3 EGL log android dl)

# .rar unpacking with UnRAR (unrar/, its own license: unrar/license.txt), kept in a library of its own
set(UNRAR_FILES
  rar strlist strfn pathfn smallfn global file filefn filcreat archive arcread unicode system crypt crc
  rawread encname resource match timefn rdwrfn consio options errhnd rarvm secpassword rijndael getbits
  sha1 sha256 blake2s hash extinfo extract volume list find unpack headers threadpool rs16 cmddata ui
  largepage filestr scantree dll qopen)
set(UNRAR_SRC rarjni.cpp)
foreach(f ${UNRAR_FILES})
  list(APPEND UNRAR_SRC unrar/${f}.cpp)
endforeach()
add_library(salinkrar SHARED ${UNRAR_SRC})
# UNIX_TIME_NS: file times with utimensat, which Android has (lutimes it lacks)
target_compile_definitions(salinkrar PRIVATE RARDLL RAR_SMP UNIX_TIME_NS _FILE_OFFSET_BITS=64 _LARGEFILE_SOURCE)
target_compile_options(salinkrar PRIVATE -O2 -std=c++11 -fexceptions -w)
target_link_libraries(salinkrar log)

# SA LINK OS NES: our own NES core (nes/), a libretro core like the downloaded ones
add_library(salinknes_libretro_android SHARED nes/cpu.c nes/ppu.c nes/apu.c nes/cart.c nes/libretro.c
  nes/boards_nintendo.c nes/boards_konami.c nes/boards_namco.c nes/boards_others.c)
target_compile_options(salinknes_libretro_android PRIVATE -O3 -Wall -fvisibility=hidden)
target_link_libraries(salinknes_libretro_android m)

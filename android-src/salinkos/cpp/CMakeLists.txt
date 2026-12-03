# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# SA LINK OS native engine (see salinkos.c). Built by the Android app's Gradle build.
cmake_minimum_required(VERSION 3.18)
project(salinkos C)
add_library(salinkos SHARED salinkos.c)
target_compile_options(salinkos PRIVATE -Wall -O2)
target_link_libraries(salinkos GLESv3 EGL log android dl)

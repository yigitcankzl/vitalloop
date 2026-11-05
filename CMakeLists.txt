cmake_minimum_required(VERSION 3.16)
project(vitalloop CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Threads REQUIRED)

add_executable(vitalloop-sim sim/main.cpp)
target_link_libraries(vitalloop-sim Threads::Threads)
target_compile_definitions(vitalloop-sim PRIVATE WEB_DIR="${CMAKE_SOURCE_DIR}/web")

add_executable(fault_matrix tests/fault_matrix.cpp)
target_compile_options(fault_matrix PRIVATE -UNDEBUG)  # asserts must run in every build type

enable_testing()
add_test(NAME fault_matrix COMMAND fault_matrix)

cmake_minimum_required(VERSION 3.16)
project(vitalloop CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Threads REQUIRED)

add_executable(vitalloop-sim sim/main.cpp)
target_link_libraries(vitalloop-sim Threads::Threads)
target_compile_definitions(vitalloop-sim PRIVATE WEB_DIR="${CMAKE_SOURCE_DIR}/web")

add_executable(fault_matrix tests/fault_matrix.cpp)
add_executable(falsify tests/falsify.cpp)
add_test(NAME falsify COMMAND falsify 2000 7)
add_executable(core_checks tests/core_checks.cpp)
add_test(NAME core_checks COMMAND core_checks)
add_executable(fda_cohort tests/fda_cohort.cpp)
add_test(NAME fda_cohort COMMAND fda_cohort ${CMAKE_SOURCE_DIR}/data/fda/relevant-seed2.txt 2)
target_compile_options(fault_matrix PRIVATE -UNDEBUG)  # asserts must run in every build type

enable_testing()
add_test(NAME fault_matrix COMMAND fault_matrix)

# Optional: Pulse Physiology Engine as the patient. Configure with
#   -DVITALLOOP_PULSE=ON -DCMAKE_PREFIX_PATH=<pulse install dir>
option(VITALLOOP_PULSE "Build targets that use the Pulse Physiology Engine" OFF)
if(VITALLOOP_PULSE)
  find_package(Pulse REQUIRED)
  add_executable(pulse_scenario tests/pulse_scenario.cpp)
  target_link_libraries(pulse_scenario Pulse::Pulse)
  add_executable(pulse_tune tests/pulse_tune.cpp)
  target_link_libraries(pulse_tune Pulse::Pulse)
  add_executable(falsify_pulse tests/falsify.cpp)
  target_compile_definitions(falsify_pulse PRIVATE VL_PULSE)
  target_link_libraries(falsify_pulse Pulse::Pulse)
  add_executable(pulse_cohort tests/pulse_cohort.cpp)
  target_link_libraries(pulse_cohort Pulse::Pulse)
  add_executable(pulse_collect tests/pulse_collect.cpp)
  target_link_libraries(pulse_collect Pulse::Pulse)
endif()

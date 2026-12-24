// C++ side of the Rust <-> Open CASCADE bridge. Everything here is a thin,
// stateless wrapper: no global state besides OCCT's own.
#pragma once
#include "rust/cxx.h"

#include <NCollection_DataMap.hxx>
#include <NCollection_IndexedMap.hxx>
#include <Standard_Failure.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS_Shape.hxx>

#include <array>
#include <atomic>
#include <memory>
#include <string>
#include <vector>

namespace rust {
namespace behavior {
// Translate every C++ exception into a Rust `Err`.
template <typename Try, typename Fail>
static void trycatch(Try&& func, Fail&& fail) noexcept {
  try {
    func();
  } catch (const Standard_Failure& e) {
    std::string msg = "OCCT: ";
    msg += e.what() ? e.what() : "unbekannter Fehler";
    fail(msg);
  } catch (const std::exception& e) {
    fail(e.what());
  } catch (...) {
    fail("unbekannte C++-Ausnahme");
  }
}
}  // namespace behavior
}  // namespace rust

namespace wb {

using ShapeMap = NCollection_IndexedMap<TopoDS_Shape, TopTools_ShapeMapHasher>;
using Color4 = std::array<float, 4>;
using ShapeColorMap = NCollection_DataMap<TopoDS_Shape, Color4, TopTools_ShapeMapHasher>;

struct Node;
struct PartMesh;
struct Entity;
struct Distance;
struct MassProps;
struct ImportOptions;
struct Bounds;
struct Polyhedron;

struct PartData {
  TopoDS_Shape shape;
  ShapeColorMap colors;  // face -> colour
  bool mesh_only = false;
};

class Document {
 public:
  std::vector<std::string> names;
  std::vector<int> parents;
  std::vector<int> part_of;
  std::vector<std::array<double, 12>> transforms;
  std::vector<Color4> colors;  // a < 0: none
  std::vector<PartData> parts;
};

class KernelShape {
 public:
  TopoDS_Shape shape;
  ShapeMap faces, edges, vertices;
};

std::unique_ptr<Document> import_document(rust::Str path, rust::Str format, const ImportOptions& opt);
rust::Vec<Node> document_nodes(const Document& doc);
std::size_t document_part_count(const Document& doc);
bool document_part_is_mesh(const Document& doc, std::size_t index);
void document_tessellate(const Document& doc, const ImportOptions& opt);
PartMesh document_part_mesh(const Document& doc, std::size_t index);
rust::Vec<std::uint8_t> document_part_brep(const Document& doc, std::size_t index);

std::unique_ptr<KernelShape> load_shape(rust::Slice<const std::uint8_t> bytes);
Entity entity_info(const KernelShape& s, std::uint8_t kind, std::uint32_t index);
Distance min_distance(const KernelShape& a, std::uint8_t ka, std::uint32_t ia, const std::array<double, 12>& xa,
                      const KernelShape& b, std::uint8_t kb, std::uint32_t ib, const std::array<double, 12>& xb);
MassProps mass_props(const KernelShape& s);
Bounds exact_bounds(const KernelShape& s, const std::array<double, 12>& xf);
rust::Vec<double> ray_hits(const KernelShape& s, const std::array<double, 3>& origin,
                           const std::array<double, 3>& dir);

// Several stored shapes as one document, to tessellate them again.
std::unique_ptr<Document> document_from_shapes(rust::Slice<const std::uint8_t> bytes,
                                               rust::Slice<const std::uint64_t> ranges);

/// Assembles a CAD file. Products and assemblies are numbered in one sequence.
class Exporter {
 public:
  Exporter();
  ~Exporter();
  std::uint32_t add_brep(rust::Slice<const std::uint8_t> bytes, const std::array<double, 12>& xf, rust::Str name,
                         const std::array<float, 4>& color, rust::Slice<const float> face_colors);
  std::uint32_t add_mesh(const Polyhedron& mesh, rust::Str name, const std::array<float, 4>& color,
                         rust::Slice<const float> face_colors);
  std::uint32_t add_assembly(rust::Str name);
  void add_component(std::uint32_t assembly, std::uint32_t child, const std::array<double, 12>& xf);
  void write(rust::Str format, rust::Str path);

 private:
  struct State;
  std::unique_ptr<State> s_;
};
std::unique_ptr<Exporter> new_exporter();

// Writes CAD files used as test fixtures (real geometry built with the kernel).
void write_fixture(rust::Str kind, rust::Str path, std::uint32_t count);

rust::String kernel_version();
void silence_kernel_output();

}  // namespace wb

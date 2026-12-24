#include "shim.h"
#include "werkblick-occt/src/lib.rs.h"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBndLib.hxx>
#include <ShapeAnalysis_CanonicalRecognition.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Sphere.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepLib.hxx>
#include <BRepLib_ToolTriangulatedShape.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <BinTools.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <GCPnts_TangentialDeflection.hxx>
#include <GProp_GProps.hxx>
#include <IGESCAFControl_Reader.hxx>
#include <Geom_Line.hxx>
#include <Geom_Plane.hxx>
#include <IGESCAFControl_Writer.hxx>
#include <IGESControl_Controller.hxx>
#include <IGESControl_Writer.hxx>
#include <Interface_Static.hxx>
#include <IntCurvesFace_ShapeIntersector.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <Message_ProgressIndicator.hxx>
#include <OSD_Parallel.hxx>
#include <Poly_Polygon3D.hxx>
#include <Poly_PolygonOnTriangulation.hxx>
#include <Poly_Triangulation.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <Standard_Version.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Application.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Iterator.hxx>
#include <UnitsMethods_LengthUnit.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <gp_Ax2.hxx>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Elips.hxx>
#include <gp_Lin.hxx>
#include <gp_Pln.hxx>
#include <gp_Sphere.hxx>
#include <gp_Torus.hxx>

#include <cmath>
#include <fstream>
#include <functional>
#include <limits>
#include <map>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

namespace wb {
namespace {

using Labels = NCollection_Sequence<TDF_Label>;
using Xf = std::array<double, 12>;

constexpr Color4 NO_COLOR{0.f, 0.f, 0.f, -1.f};
constexpr Xf IDENTITY{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0};

class Progress : public Message_ProgressIndicator {
 public:
  void Show(const Message_ProgressScope&, const bool) override { on_progress(GetPosition()); }
};

Xf to_array(const gp_Trsf& t) {
  Xf m;
  for (int r = 0; r < 3; ++r)
    for (int c = 0; c < 4; ++c) m[r * 4 + c] = t.Value(r + 1, c + 1);
  return m;
}

gp_Trsf to_trsf(const Xf& m) {
  gp_Trsf t;
  t.SetValues(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]);
  return t;
}

TopoDS_Shape placed(const TopoDS_Shape& s, const Xf& m) {
  if (m == IDENTITY) return s;
  const gp_Trsf t = to_trsf(m);
  if (t.IsNegative() || std::abs(std::abs(t.ScaleFactor()) - 1.0) > 1e-9)
    return BRepBuilderAPI_Transform(s, t, true).Shape();
  return s.Moved(TopLoc_Location(t));
}

std::array<double, 3> arr(const gp_XYZ& p) { return {p.X(), p.Y(), p.Z()}; }
std::array<double, 3> arr(const gp_Pnt& p) { return arr(p.XYZ()); }
std::array<double, 3> arr(const gp_Dir& p) { return arr(p.XYZ()); }

bool has(const TopoDS_Shape& s, TopAbs_ShapeEnum type) { return TopExp_Explorer(s, type).More(); }

bool is_body(const TopoDS_Shape& s) {
  return has(s, TopAbs_SOLID) || (!has(s, TopAbs_SOLID) && has(s, TopAbs_SHELL));
}

// ------------------------------------------------------------------ import

class Builder {
 public:
  Builder(Document& out, const occ::handle<TDocStd_Document>& doc, bool german)
      : out_(out),
        german_(german),
        shapes_(XCAFDoc_DocumentTool::ShapeTool(doc->Main())),
        colors_(XCAFDoc_DocumentTool::ColorTool(doc->Main())) {}
  Builder(Document& out, bool german) : out_(out), german_(german) {}

  void label(const TDF_Label& label, int parent, Color4 inherited) {
    TDF_Label target = label;
    if (XCAFDoc_ShapeTool::IsReference(label)) XCAFDoc_ShapeTool::GetReferredShape(label, target);
    const Color4 own = color_of(target);
    const Color4 inst = target.IsEqual(label) ? NO_COLOR : color_of(label);
    // An occurrence colour wins over the colour of the referenced product.
    Color4 color = inst[3] >= 0 ? inst : (own[3] >= 0 ? own : inherited);

    std::string name = name_of(target);
    if (name.empty()) name = name_of(label);
    const gp_Trsf loc = XCAFDoc_ShapeTool::GetLocation(label).Transformation();

    if (XCAFDoc_ShapeTool::IsAssembly(target)) {
      const int id = add_node(parent, name.empty() ? word("Assembly", "Baugruppe") : name, -1, loc, color);
      Labels comps;
      XCAFDoc_ShapeTool::GetComponents(target, comps);
      for (const TDF_Label& c : comps) this->label(c, id, color);
      return;
    }
    TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape(target);
    if (shape.IsNull()) return;
    collect_subshapes(target);
    body(shape, parent, name.empty() ? word("Part", "Bauteil") : name, loc, color);
  }

  // Splits multi-body compounds so that every solid can be selected on its own.
  void body(const TopoDS_Shape& located, int parent, const std::string& name, const gp_Trsf& outer, Color4 color) {
    const gp_Trsf trsf = outer * located.Location().Transformation();
    const TopoDS_Shape shape = located.Located(TopLoc_Location());
    if (const Color4* c = sub_colors_.Seek(shape)) color = *c;

    if (shape.ShapeType() == TopAbs_COMPOUND || shape.ShapeType() == TopAbs_COMPSOLID) {
      std::vector<TopoDS_Shape> bodies, loose;
      for (TopoDS_Iterator it(shape); it.More(); it.Next())
        (is_body(it.Value()) ? bodies : loose).push_back(it.Value());
      if (bodies.size() == 1 && loose.empty()) {
        body(bodies[0], parent, sub_name(bodies[0], name), trsf, color);
        return;
      }
      if (!bodies.empty()) {
        const int id = add_node(parent, name, -1, trsf, color);
        int n = 0;
        for (const TopoDS_Shape& b : bodies) {
          ++n;
          body(b, id, sub_name(b, name + word(" – Body ", " – Körper ") + std::to_string(n)), gp_Trsf(), color);
        }
        if (!loose.empty()) {
          BRep_Builder bb;
          TopoDS_Compound rest;
          bb.MakeCompound(rest);
          for (const TopoDS_Shape& l : loose) bb.Add(rest, l);
          leaf(rest, id, name + word(" – Auxiliary geometry", " – Hilfsgeometrie"), gp_Trsf(), color);
        }
        return;
      }
    }
    leaf(shape, parent, name, trsf, color);
  }

  int add_node(int parent, const std::string& name, int part, const gp_Trsf& t, const Color4& color) {
    out_.parents.push_back(parent);
    out_.names.push_back(name);
    out_.part_of.push_back(part);
    out_.transforms.push_back(to_array(t));
    out_.colors.push_back(color);
    return static_cast<int>(out_.names.size()) - 1;
  }

  void leaf(const TopoDS_Shape& shape, int parent, const std::string& name, const gp_Trsf& t, const Color4& color) {
    if (!has(shape, TopAbs_EDGE) && !has(shape, TopAbs_FACE)) return;
    int part;
    if (const int* found = part_index_.Seek(shape)) {
      part = *found;
    } else {
      PartData data;
      data.shape = shape;
      for (TopExp_Explorer ex(shape, TopAbs_FACE); ex.More(); ex.Next()) {
        if (const Color4* c = face_colors_.Seek(ex.Current())) data.colors.Bind(ex.Current(), *c);
        if (BRep_Tool::Surface(TopoDS::Face(ex.Current())).IsNull()) data.mesh_only = true;
      }
      part = static_cast<int>(out_.parts.size());
      out_.parts.push_back(data);
      part_index_.Bind(shape, part);
    }
    add_node(parent, name, part, t, color);
  }

  // IGES often delivers hundreds of unconnected faces. Sew them to a body.
  void face_soup(const std::vector<TDF_Label>& labels, const std::string& name) {
    BRepBuilderAPI_Sewing sewing(1e-3);
    std::vector<std::pair<TopoDS_Shape, Color4>> colored;
    BRep_Builder bb;
    TopoDS_Compound wires;
    bb.MakeCompound(wires);
    bool any_face = false;
    for (const TDF_Label& l : labels) {
      const TopoDS_Shape s = XCAFDoc_ShapeTool::GetShape(l);
      const Color4 c = color_of(l);
      collect_subshapes(l);
      bool face = false;
      for (TopExp_Explorer ex(s, TopAbs_FACE); ex.More(); ex.Next()) {
        face = any_face = true;
        sewing.Add(ex.Current());
        const Color4* own = face_colors_.Seek(ex.Current());
        if (own || c[3] >= 0) colored.emplace_back(ex.Current(), own ? *own : c);
      }
      if (!face) bb.Add(wires, s);
    }
    if (any_face) {
      sewing.Perform();
      for (const auto& [face, c] : colored) {
        const TopoDS_Shape m = sewing.IsModified(face) ? sewing.Modified(face) : face;
        for (TopExp_Explorer ex(m, TopAbs_FACE); ex.More(); ex.Next()) face_colors_.Bind(ex.Current(), c);
      }
      TopoDS_Shape sewn = sewing.SewedShape();
      BRep_Builder b2;
      TopoDS_Compound result;
      b2.MakeCompound(result);
      std::unordered_set<const void*> in_shell;
      for (TopExp_Explorer ex(sewn, TopAbs_SHELL); ex.More(); ex.Next()) {
        TopoDS_Shell shell = TopoDS::Shell(ex.Current());
        if (BRep_Tool::IsClosed(shell)) {
          TopoDS_Solid solid = BRepBuilderAPI_MakeSolid(shell).Solid();
          BRepLib::OrientClosedSolid(solid);
          b2.Add(result, solid);
        } else {
          b2.Add(result, shell);
        }
      }
      for (TopExp_Explorer ex(sewn, TopAbs_FACE, TopAbs_SHELL); ex.More(); ex.Next()) b2.Add(result, ex.Current());
      body(result, -1, name, gp_Trsf(), NO_COLOR);
    }
    if (has(wires, TopAbs_EDGE)) leaf(wires, -1, name + " – Kurven", gp_Trsf(), NO_COLOR);
  }

 private:
  static std::string name_of(const TDF_Label& l) {
    occ::handle<TDataStd_Name> attr;
    if (!l.FindAttribute(TDataStd_Name::GetID(), attr)) return {};
    const TCollection_AsciiString s(attr->Get(), 0);  // UTF-8
    std::string name = s.ToCString();
    // XCAF generates these technical names for unnamed products.
    for (const char* generic : {"COMPOUND", "SOLID", "SHELL", "FACE", "ASSEMBLY", "COMPSOLID"})
      if (name == generic) return {};
    return name;
  }

  static Color4 color_of(const TDF_Label& l) {
    Quantity_ColorRGBA c;
    for (XCAFDoc_ColorType type : {XCAFDoc_ColorSurf, XCAFDoc_ColorGen, XCAFDoc_ColorCurv})
      if (XCAFDoc_ColorTool::GetColor(l, type, c)) {
        double r, g, b;
        c.GetRGB().Values(r, g, b, Quantity_TOC_sRGB);
        return {float(r), float(g), float(b), c.Alpha()};
      }
    return NO_COLOR;
  }

  std::string sub_name(const TopoDS_Shape& s, const std::string& fallback) const {
    const std::string* n = sub_names_.Seek(s.Located(TopLoc_Location()));
    return n && !n->empty() ? *n : fallback;
  }

  void collect_subshapes(const TDF_Label& label) {
    Labels subs;
    if (!XCAFDoc_ShapeTool::GetSubShapes(label, subs)) return;
    // Bodies first, faces last: the most specific colour wins.
    for (int pass = 0; pass < 2; ++pass)
      for (const TDF_Label& sub : subs) {
        const TopoDS_Shape s = XCAFDoc_ShapeTool::GetShape(sub);
        if (s.IsNull() || (s.ShapeType() == TopAbs_FACE) != (pass == 1)) continue;
        const TopoDS_Shape key = s.Located(TopLoc_Location());
        if (pass == 0) sub_names_.Bind(key, name_of(sub));
        const Color4 c = color_of(sub);
        if (c[3] < 0) continue;
        if (s.ShapeType() == TopAbs_SOLID) {
          sub_colors_.Bind(key, c);
        } else if (s.ShapeType() < TopAbs_WIRE) {
          for (TopExp_Explorer ex(s, TopAbs_FACE); ex.More(); ex.Next()) face_colors_.Bind(ex.Current(), c);
        }
      }
  }

  /// For names of parts that have none
  const char* word(const char* english, const char* german) const { return german_ ? german : english; }

  Document& out_;
  bool german_;
  occ::handle<XCAFDoc_ShapeTool> shapes_;
  occ::handle<XCAFDoc_ColorTool> colors_;
  NCollection_DataMap<TopoDS_Shape, int, TopTools_ShapeMapHasher> part_index_;
  ShapeColorMap face_colors_, sub_colors_;
  NCollection_DataMap<TopoDS_Shape, std::string, TopTools_ShapeMapHasher> sub_names_;
};

occ::handle<TDocStd_Document> new_xcaf() {
  occ::handle<TDocStd_Application> app = new TDocStd_Application();
  occ::handle<TDocStd_Document> doc;
  app->NewDocument("MDTV-XCAF", doc);
  if (doc.IsNull()) doc = new TDocStd_Document("MDTV-XCAF");
  XCAFDoc_DocumentTool::Set(doc->Main());
  XCAFDoc_DocumentTool::SetLengthUnit(doc, 1.0, UnitsMethods_LengthUnit_Millimeter);
  return doc;
}

std::string stem(const std::string& path) {
  const auto slash = path.find_last_of("/\\");
  std::string s = slash == std::string::npos ? path : path.substr(slash + 1);
  const auto dot = s.find_last_of('.');
  return dot == std::string::npos || dot == 0 ? s : s.substr(0, dot);
}

std::ifstream open_utf8(const std::string& path) {
#ifdef _WIN32
  const TCollection_ExtendedString wide(path.c_str(), true);
  return std::ifstream(reinterpret_cast<const wchar_t*>(wide.ToExtString()), std::ios::binary);
#else
  return std::ifstream(path, std::ios::binary);
#endif
}

void check_status(IFSelect_ReturnStatus status, const char* format) {
  if (status == IFSelect_RetDone) return;
  throw std::runtime_error(std::string("The file is not a readable ") + format + " file.");
}

}  // namespace

std::unique_ptr<Document> import_document(rust::Str rpath, rust::Str rformat, const ImportOptions& opt) {
  const std::string path(rpath), format(rformat);
  auto out = std::make_unique<Document>();
  occ::handle<Progress> progress = new Progress();

  if (format == "brep") {
    std::ifstream probe = open_utf8(path);
    if (!probe) throw std::runtime_error("The file cannot be opened.");
    char head[32] = {};
    probe.read(head, sizeof(head) - 1);
    probe.clear();
    probe.seekg(0);
    TopoDS_Shape shape;
    if (std::string(head).find("Open CASCADE Topology") != std::string::npos ||
        std::string(head).find("CASCADE") == std::string::npos) {
      BinTools::Read(shape, probe, progress->Start());
    }
    if (shape.IsNull()) {
      probe.clear();
      probe.seekg(0);
      BRep_Builder b;
      BRepTools::Read(shape, probe, b, progress->Start());
    }
    if (shape.IsNull()) throw std::runtime_error("The file is not a readable BREP file.");
    Builder(*out, opt.german).body(shape, -1, stem(path), gp_Trsf(), NO_COLOR);
  } else {
    occ::handle<TDocStd_Document> doc = new_xcaf();
    if (format == "step") {
      STEPCAFControl_Reader reader;
      reader.SetColorMode(true);
      reader.SetNameMode(true);
      reader.SetLayerMode(false);
      reader.SetPropsMode(false);
      check_status(reader.ReadFile(path.c_str()), "STEP");
      if (!reader.Transfer(doc, progress->Start()))
        throw std::runtime_error("The STEP file contains no transferable geometry.");
    } else if (format == "iges") {
      IGESCAFControl_Reader reader;
      reader.SetColorMode(true);
      reader.SetNameMode(true);
      check_status(reader.ReadFile(path.c_str()), "IGES");
      if (!reader.Transfer(doc, progress->Start()))
        throw std::runtime_error("The IGES file contains no transferable geometry.");
    } else {
      throw std::runtime_error("Unbekanntes Format: " + format);
    }

    Labels roots;
    XCAFDoc_DocumentTool::ShapeTool(doc->Main())->GetFreeShapes(roots);
    Builder builder(*out, doc, opt.german);
    std::vector<TDF_Label> soup;
    for (const TDF_Label& root : roots) {
      const TopoDS_Shape s = XCAFDoc_ShapeTool::GetShape(root);
      if (format == "iges" && !XCAFDoc_ShapeTool::IsAssembly(root) && !has(s, TopAbs_SOLID))
        soup.push_back(root);
      else
        builder.label(root, -1, NO_COLOR);
    }
    if (!soup.empty()) builder.face_soup(soup, stem(path));
  }
  if (out->parts.empty()) throw std::runtime_error("The file contains no geometry that can be displayed.");
  return out;
}

rust::Vec<Node> document_nodes(const Document& d) {
  rust::Vec<Node> v;
  v.reserve(d.names.size());
  for (std::size_t i = 0; i < d.names.size(); ++i) {
    Node n;
    n.parent = d.parents[i];
    n.part = d.part_of[i];
    n.name = rust::String::lossy(d.names[i]);
    n.transform = d.transforms[i];
    n.color = d.colors[i];
    v.push_back(std::move(n));
  }
  return v;
}

std::size_t document_part_count(const Document& d) { return d.parts.size(); }
bool document_part_is_mesh(const Document& d, std::size_t i) { return d.parts.at(i).mesh_only; }

void document_tessellate(const Document& doc, const ImportOptions& opt) {
  // Parts are meshed in parallel; parts that share topology with another part
  // and very large parts are meshed one after another with internal parallelism.
  std::unordered_map<const void*, std::size_t> owner;
  std::vector<bool> serial(doc.parts.size(), false);
  for (std::size_t i = 0; i < doc.parts.size(); ++i) {
    if (doc.parts[i].mesh_only) continue;
    ShapeMap faces, edges;
    TopExp::MapShapes(doc.parts[i].shape, TopAbs_FACE, faces);
    TopExp::MapShapes(doc.parts[i].shape, TopAbs_EDGE, edges);
    if (faces.Extent() > 400) serial[i] = true;
    for (const ShapeMap* m : {&faces, &edges})
      for (int k = 1; k <= m->Extent(); ++k) {
        const auto [it, fresh] = owner.emplace((*m)(k).TShape().get(), i);
        if (!fresh && it->second != i) serial[i] = serial[it->second] = true;
      }
  }
  std::vector<std::size_t> par, seq;
  for (std::size_t i = 0; i < doc.parts.size(); ++i)
    if (!doc.parts[i].mesh_only) (serial[i] ? seq : par).push_back(i);

  std::atomic<std::size_t> done{0};
  const double total = double(std::max<std::size_t>(1, par.size() + seq.size()));
  const auto mesh = [&](std::size_t i, bool parallel) {
    const TopoDS_Shape& s = doc.parts[i].shape;
    if (has(s, TopAbs_FACE)) {
      try {
        Bnd_Box box;
        BRepBndLib::Add(s, box, false);
        IMeshTools_Parameters p;
        const double diag = box.IsVoid() ? 1.0 : std::sqrt(box.SquareExtent());
        p.Deflection = std::max(diag * opt.relative_deflection, 1e-4);
        p.Angle = opt.angular_deflection;
        p.InParallel = parallel;
        p.AllowQualityDecrease = true;
        BRepMesh_IncrementalMesh m(s, p);
      } catch (const Standard_Failure&) {
        // Faces without triangulation are reported through failed_faces.
      }
    }
    on_progress(double(++done) / total);
  };
  OSD_Parallel::For(0, int(par.size()), [&](int k) { mesh(par[k], false); });
  for (std::size_t i : seq) mesh(i, true);
}

PartMesh document_part_mesh(const Document& doc, std::size_t index) {
  const PartData& part = doc.parts.at(index);
  PartMesh out;
  out.failed_faces = 0;
  ShapeMap faces, edges, vertices;
  TopExp::MapShapes(part.shape, TopAbs_FACE, faces);
  TopExp::MapShapes(part.shape, TopAbs_EDGE, edges);
  TopExp::MapShapes(part.shape, TopAbs_VERTEX, vertices);

  std::vector<std::vector<double>> edge_poly(edges.Extent() + 1);
  std::vector<bool> edge_hidden(edges.Extent() + 1, false);
  std::vector<bool> edge_on_face(edges.Extent() + 1, false);

  out.face_start.push_back(0);
  out.face_edge_start.push_back(0);
  for (int f = 1; f <= faces.Extent(); ++f) {
    const TopoDS_Face face = TopoDS::Face(faces(f));
    const Color4* c = part.colors.Seek(face);
    for (int k = 0; k < 4; ++k) out.face_colors.push_back(c ? (*c)[k] : (k == 3 ? -1.f : 0.f));

    TopLoc_Location loc;
    const occ::handle<Poly_Triangulation>& tri = BRep_Tool::Triangulation(face, loc);
    if (tri.IsNull() || tri->NbTriangles() == 0) {
      ++out.failed_faces;
    } else {
      if (!tri->HasNormals()) {
        if (part.mesh_only)
          tri->ComputeNormals();
        else
          BRepLib_ToolTriangulatedShape::ComputeNormals(face, tri);
      }
      const gp_Trsf t = loc.Transformation();
      const bool flip = (face.Orientation() == TopAbs_REVERSED);
      const bool swap = flip != t.IsNegative();
      const std::uint32_t base = std::uint32_t(out.positions.size() / 3);
      for (int n = 1; n <= tri->NbNodes(); ++n) {
        const gp_Pnt p = tri->Node(n).Transformed(t);
        gp_Dir d = tri->Normal(n).Transformed(t);
        if (flip) d.Reverse();
        for (double v : {p.X(), p.Y(), p.Z()}) out.positions.push_back(v);
        for (double v : {d.X(), d.Y(), d.Z()}) out.normals.push_back(float(v));
      }
      for (int n = 1; n <= tri->NbTriangles(); ++n) {
        int a, b, cc;
        tri->Triangle(n).Get(a, b, cc);
        if (swap) std::swap(b, cc);
        for (int v : {a, b, cc}) out.indices.push_back(base + std::uint32_t(v - 1));
      }
      for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
        const TopoDS_Edge edge = TopoDS::Edge(ex.Current());
        const int e = edges.FindIndex(edge);
        if (e == 0) continue;
        edge_on_face[e] = true;
        if (BRep_Tool::Degenerated(edge) || BRep_Tool::IsClosed(edge, face)) edge_hidden[e] = true;
        if (!edge_poly[e].empty() || edge_hidden[e]) continue;
        const occ::handle<Poly_PolygonOnTriangulation>& poly = BRep_Tool::PolygonOnTriangulation(edge, tri, loc);
        if (poly.IsNull()) continue;
        for (int n = 1; n <= poly->NbNodes(); ++n) {
          const gp_Pnt p = tri->Node(poly->Node(n)).Transformed(t);
          for (double v : {p.X(), p.Y(), p.Z()}) edge_poly[e].push_back(v);
        }
      }
    }
    out.face_start.push_back(std::uint32_t(out.indices.size() / 3));
    ShapeMap own;
    TopExp::MapShapes(face, TopAbs_EDGE, own);
    for (int k = 1; k <= own.Extent(); ++k) {
      const int e = edges.FindIndex(own(k));
      if (e > 0 && !edge_hidden[e]) out.face_edges.push_back(std::uint32_t(e - 1));
    }
    out.face_edge_start.push_back(std::uint32_t(out.face_edges.size()));
  }

  out.edge_start.push_back(0);
  for (int e = 1; e <= edges.Extent(); ++e) {
    const TopoDS_Edge edge = TopoDS::Edge(edges(e));
    if (edge_poly[e].empty() && !edge_hidden[e] && !BRep_Tool::Degenerated(edge)) {
      try {
        BRepAdaptor_Curve curve(edge);
        const double len = GCPnts_AbscissaPoint::Length(curve, 1e-3);
        GCPnts_TangentialDeflection d(curve, 0.15, std::max(len * 0.002, 1e-4));
        for (int n = 1; n <= d.NbPoints(); ++n) {
          const gp_Pnt p = d.Value(n);
          for (double v : {p.X(), p.Y(), p.Z()}) edge_poly[e].push_back(v);
        }
      } catch (const Standard_Failure&) {
      }
    }
    for (double v : edge_poly[e]) out.edge_points.push_back(v);
    out.edge_start.push_back(std::uint32_t(out.edge_points.size() / 3));
  }
  for (int v = 1; v <= vertices.Extent(); ++v) {
    const gp_Pnt p = BRep_Tool::Pnt(TopoDS::Vertex(vertices(v)));
    for (double x : {p.X(), p.Y(), p.Z()}) out.vertices.push_back(x);
  }
  return out;
}

rust::Vec<std::uint8_t> document_part_brep(const Document& doc, std::size_t index) {
  std::ostringstream os(std::ios::binary);
  BinTools::Write(doc.parts.at(index).shape, os, false, false, BinTools_FormatVersion_CURRENT);
  const std::string s = os.str();
  rust::Vec<std::uint8_t> v;
  v.reserve(s.size());
  for (char c : s) v.push_back(std::uint8_t(c));
  return v;
}

// ------------------------------------------------------------------ kernel

std::unique_ptr<KernelShape> load_shape(rust::Slice<const std::uint8_t> bytes) {
  std::istringstream is(std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()), std::ios::binary);
  auto k = std::make_unique<KernelShape>();
  BinTools::Read(k->shape, is);
  if (k->shape.IsNull()) throw std::runtime_error("A CAD body could not be loaded.");
  TopExp::MapShapes(k->shape, TopAbs_FACE, k->faces);
  TopExp::MapShapes(k->shape, TopAbs_EDGE, k->edges);
  TopExp::MapShapes(k->shape, TopAbs_VERTEX, k->vertices);
  return k;
}

namespace {

TopoDS_Shape sub(const KernelShape& s, std::uint8_t kind, std::uint32_t index) {
  if (kind == 4) return BRepBuilderAPI_MakeVertex(gp_Pnt(0, 0, 0)).Vertex();
  const ShapeMap* m = kind == 0 ? &s.faces : kind == 1 ? &s.edges : kind == 2 ? &s.vertices : nullptr;
  if (!m) return s.shape;
  if (index >= std::uint32_t(m->Extent())) throw std::out_of_range("The geometry element does not exist.");
  return (*m)(int(index) + 1);
}

/// Many exporters write planes, cylinders, cones and spheres as splines.
void recognise(const TopoDS_Face& face, const BRepAdaptor_Surface& s, bool rev, Entity& e) {
  std::vector<gp_Pnt> rim;
  for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
    const TopoDS_Edge edge = TopoDS::Edge(ex.Current());
    if (BRep_Tool::Degenerated(edge)) continue;
    BRepAdaptor_Curve c(edge);
    for (int i = 0; i <= 24; ++i)
      rim.push_back(c.Value(c.FirstParameter() + (c.LastParameter() - c.FirstParameter()) * i / 24.0));
  }
  if (rim.size() < 3) return;
  double size = 0;
  for (const gp_Pnt& p : rim) size = std::max(size, p.Distance(rim[0]));
  const double tol = size * 2e-4;
  double u0, u1, v0, v1;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  gp_Pnt mid;
  gp_Vec du, dv;
  s.D1((u0 + u1) / 2, (v0 + v1) / 2, mid, du, dv);
  gp_Vec normal = du.Crossed(dv);
  if (normal.Magnitude() < 1e-300) return;
  normal.Normalize();
  if (rev) normal.Reverse();
  const auto recognised = [&](const char* name, const gp_Pnt& at, const gp_Dir& d) {
    e.geometry = name;
    e.point = arr(at);
    e.direction = arr(d);
    e.has_direction = true;
  };
  // Extent along the axis and arc covered by the rim
  const auto measure = [&](const gp_Ax1& ax, double& lo, double& hi) {
    const gp_Ax2 frame(ax.Location(), ax.Direction());
    std::vector<double> a;
    lo = 1e300, hi = -1e300;
    for (const gp_Pnt& p : rim) {
      const gp_Vec v(ax.Location(), p);
      const double h = v.Dot(gp_Vec(ax.Direction()));
      lo = std::min(lo, h);
      hi = std::max(hi, h);
      a.push_back(std::atan2(v.Dot(gp_Vec(frame.YDirection())), v.Dot(gp_Vec(frame.XDirection()))));
    }
    std::sort(a.begin(), a.end());
    double gap = a.front() + 2 * M_PI - a.back();
    for (std::size_t i = 1; i < a.size(); ++i) gap = std::max(gap, a[i] - a[i - 1]);
    return gap < 0.3 ? 2 * M_PI : 2 * M_PI - gap;
  };
  const auto inwards = [&](const gp_Ax1& ax) {
    const gp_Vec v(ax.Location(), mid);
    const gp_Vec d(ax.Direction());
    return (v - d * v.Dot(d)).Dot(normal) < 0;
  };
  ShapeAnalysis_CanonicalRecognition r(face);
  gp_Pln plane;
  gp_Cylinder cylinder;
  gp_Cone cone;
  gp_Sphere sphere;
  double lo, hi;
  if (r.IsPlane(tol, plane)) {
    recognised("plane", plane.Location(), gp_Dir(normal));
    return;
  }
  r.ClearStatus();
  if (r.IsCylinder(tol, cylinder) && cylinder.Radius() < 20 * size) {
    e.angle = measure(cylinder.Axis(), lo, hi);
    recognised("cylinder", cylinder.Location(), cylinder.Axis().Direction());
    e.radius = cylinder.Radius();
    e.axial_length = hi - lo;
    e.is_hole = inwards(cylinder.Axis());
    return;
  }
  r.ClearStatus();
  if (r.IsCone(tol, cone) && std::abs(cone.SemiAngle()) > 0.02 && std::abs(cone.SemiAngle()) < 1.55) {
    measure(cone.Axis(), lo, hi);
    recognised("cone", cone.Location(), cone.Axis().Direction());
    e.angle = std::abs(cone.SemiAngle());
    e.radius = std::abs(cone.RefRadius() + lo * std::tan(cone.SemiAngle()));
    e.radius2 = std::abs(cone.RefRadius() + hi * std::tan(cone.SemiAngle()));
    e.axial_length = hi - lo;
    e.is_hole = inwards(cone.Axis());
    return;
  }
  r.ClearStatus();
  if (r.IsSphere(tol, sphere) && sphere.Radius() < 20 * size) {
    e.geometry = "sphere";
    e.point = arr(sphere.Location());
    e.radius = sphere.Radius();
    e.is_hole = gp_Vec(sphere.Location(), mid).Dot(normal) < 0;
  }
}

Entity face_info(const TopoDS_Face& face) {
  Entity e{};
  BRepAdaptor_Surface s(face);
  GProp_GProps props;
  BRepGProp::SurfaceProperties(face, props);
  e.size = std::abs(props.Mass());
  e.centroid = arr(props.CentreOfMass());
  const bool rev = face.Orientation() == TopAbs_REVERSED;
  double u0, u1, v0, v1;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const auto axis = [&](const gp_Ax3& p) {
    e.point = arr(p.Location());
    e.direction = arr(p.Direction());
    e.has_direction = true;
    e.is_hole = rev == p.Direct();
  };
  switch (s.GetType()) {
    case GeomAbs_Plane: {
      const gp_Pln p = s.Plane();
      gp_Dir n = p.Axis().Direction();
      if (!p.Position().Direct()) n.Reverse();
      if (rev) n.Reverse();
      e.geometry = "plane";
      e.point = arr(p.Location());
      e.direction = arr(n);
      e.has_direction = true;
      break;
    }
    case GeomAbs_Cylinder:
      e.geometry = "cylinder";
      axis(s.Cylinder().Position());
      e.radius = s.Cylinder().Radius();
      e.angle = u1 - u0;
      e.axial_length = v1 - v0;
      break;
    case GeomAbs_Cone: {
      const gp_Cone c = s.Cone();
      e.geometry = "cone";
      axis(c.Position());
      e.angle = std::abs(c.SemiAngle());
      e.radius = std::abs(c.RefRadius() + v0 * std::sin(c.SemiAngle()));
      e.radius2 = std::abs(c.RefRadius() + v1 * std::sin(c.SemiAngle()));
      e.axial_length = std::abs((v1 - v0) * std::cos(c.SemiAngle()));
      break;
    }
    case GeomAbs_Sphere:
      e.geometry = "sphere";
      axis(s.Sphere().Position());
      e.has_direction = false;
      e.radius = s.Sphere().Radius();
      break;
    case GeomAbs_Torus:
      e.geometry = "torus";
      axis(s.Torus().Position());
      e.radius = s.Torus().MajorRadius();
      e.radius2 = s.Torus().MinorRadius();
      break;
    default:
      e.geometry = "freeform";
      e.point = e.centroid;
      recognise(face, s, rev, e);
  }
  for (TopExp_Explorer ex(BRepTools::OuterWire(face), TopAbs_EDGE); ex.More(); ex.Next()) {
    const TopoDS_Edge edge = TopoDS::Edge(ex.Current());
    if (BRep_Tool::Degenerated(edge) || BRep_Tool::IsClosed(edge, face)) continue;
    BRepAdaptor_Curve c(edge);
    e.perimeter += GCPnts_AbscissaPoint::Length(c, 1e-7);
  }
  return e;
}

Entity edge_info(const TopoDS_Edge& edge) {
  Entity e{};
  e.geometry = "curve";
  if (BRep_Tool::Degenerated(edge)) return e;
  BRepAdaptor_Curve c(edge);
  const double a = c.FirstParameter(), b = c.LastParameter();
  e.size = GCPnts_AbscissaPoint::Length(c, 1e-7);
  e.start = arr(c.Value(a));
  e.end = arr(c.Value(b));
  GProp_GProps props;
  BRepGProp::LinearProperties(edge, props);
  e.centroid = arr(props.CentreOfMass());
  e.point = e.centroid;
  switch (c.GetType()) {
    case GeomAbs_Line:
      e.geometry = "line";
      e.direction = arr(c.Line().Direction());
      e.has_direction = true;
      break;
    case GeomAbs_Circle:
      e.geometry = "circle";
      e.radius = c.Circle().Radius();
      e.point = arr(c.Circle().Location());
      e.direction = arr(c.Circle().Axis().Direction());
      e.has_direction = true;
      e.angle = b - a;
      break;
    case GeomAbs_Ellipse:
      e.geometry = "ellipse";
      e.radius = c.Ellipse().MajorRadius();
      e.radius2 = c.Ellipse().MinorRadius();
      e.point = arr(c.Ellipse().Location());
      e.direction = arr(c.Ellipse().Axis().Direction());
      e.has_direction = true;
      e.angle = b - a;
      break;
    default:
      break;
  }
  return e;
}

}  // namespace

Entity entity_info(const KernelShape& s, std::uint8_t kind, std::uint32_t index) {
  const TopoDS_Shape shape = sub(s, kind, index);
  if (kind == 0) return face_info(TopoDS::Face(shape));
  if (kind == 1) return edge_info(TopoDS::Edge(shape));
  if (kind == 2) {
    Entity e{};
    e.geometry = "vertex";
    e.point = e.centroid = e.start = e.end = arr(BRep_Tool::Pnt(TopoDS::Vertex(shape)));
    return e;
  }
  throw std::invalid_argument("Unbekannter Elementtyp.");
}

Distance min_distance(const KernelShape& a, std::uint8_t ka, std::uint32_t ia, const Xf& xa, const KernelShape& b,
                      std::uint8_t kb, std::uint32_t ib, const Xf& xb) {
  const TopoDS_Shape sa = placed(sub(a, ka, ia), xa), sb = placed(sub(b, kb, ib), xb);
  BRepExtrema_DistShapeShape d;
  d.SetMultiThread(true);
  d.LoadS1(sa);
  d.LoadS2(sb);
  if (!d.Perform() || !d.IsDone() || d.NbSolution() < 1)
    throw std::runtime_error("The distance could not be calculated.");
  Distance r;
  r.value = d.Value();
  r.p1 = arr(d.PointOnShape1(1));
  r.p2 = arr(d.PointOnShape2(1));
  return r;
}

MassProps mass_props(const KernelShape& s) {
  MassProps r{};
  GProp_GProps surface;
  BRepGProp::SurfaceProperties(s.shape, surface);
  r.area = std::abs(surface.Mass());
  if (r.area > 0) r.centroid = arr(surface.CentreOfMass());

  GProp_GProps volume;
  bool any = false, closed = true;
  const auto add = [&](const TopoDS_Shape& body) {
    for (TopExp_Explorer ex(body, TopAbs_SHELL); ex.More(); ex.Next())
      if (!BRep_Tool::IsClosed(ex.Current())) closed = false;
    GProp_GProps p;
    BRepGProp::VolumeProperties(body, p);
    // Inside-out solids yield negative volumes.
    volume.Add(p, p.Mass() < 0 ? -1.0 : 1.0);
    any = true;
  };
  ShapeMap solids;
  TopExp::MapShapes(s.shape, TopAbs_SOLID, solids);
  for (int i = 1; i <= solids.Extent(); ++i) add(solids(i));
  for (TopExp_Explorer ex(s.shape, TopAbs_SHELL, TopAbs_SOLID); ex.More(); ex.Next()) {
    if (BRep_Tool::IsClosed(ex.Current()))
      add(ex.Current());
    else
      closed = false;
  }
  if (has(s.shape, TopAbs_FACE) && TopExp_Explorer(s.shape, TopAbs_FACE, TopAbs_SHELL).More()) closed = false;
  r.closed = any && closed;
  if (any && volume.Mass() > 0) {
    r.volume = volume.Mass();
    r.centroid = arr(volume.CentreOfMass());
    const gp_Mat m = volume.MatrixOfInertia();
    for (int i = 0; i < 3; ++i)
      for (int j = 0; j < 3; ++j) r.inertia[i * 3 + j] = m(i + 1, j + 1);
  }
  return r;
}

Bounds exact_bounds(const KernelShape& s, const Xf& xf) {
  Bnd_Box box;
  BRepBndLib::AddOptimal(placed(s.shape, xf), box, false, false);
  if (box.IsVoid()) throw std::runtime_error("Leere Geometrie.");
  Bounds b;
  box.Get(b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]);
  return b;
}

rust::Vec<double> ray_hits(const KernelShape& s, const std::array<double, 3>& o, const std::array<double, 3>& d) {
  IntCurvesFace_ShapeIntersector x;
  x.Load(s.shape, 1e-7);
  x.Perform(gp_Lin(gp_Pnt(o[0], o[1], o[2]), gp_Dir(d[0], d[1], d[2])), -std::numeric_limits<double>::max(),
            std::numeric_limits<double>::max());
  rust::Vec<double> out;
  if (!x.IsDone()) return out;
  x.SortResult();
  for (int i = 1; i <= x.NbPnt(); ++i) out.push_back(x.WParameter(i));
  return out;
}

// ------------------------------------------------------------------ export

std::unique_ptr<Document> document_from_shapes(rust::Slice<const std::uint8_t> bytes,
                                               rust::Slice<const std::uint64_t> ranges) {
  auto out = std::make_unique<Document>();
  for (std::size_t i = 0; i + 1 < ranges.size(); i += 2) {
    if (ranges[i] + ranges[i + 1] > bytes.size()) throw std::runtime_error("CAD body missing.");
    std::istringstream is(std::string(reinterpret_cast<const char*>(bytes.data()) + ranges[i], ranges[i + 1]),
                          std::ios::binary);
    PartData data;
    BinTools::Read(data.shape, is);
    if (data.shape.IsNull()) throw std::runtime_error("A CAD body could not be loaded.");
    out->parts.push_back(data);
  }
  return out;
}

namespace {

/// Shape of a polyhedron; `faces` receives its faces in their original order.
TopoDS_Shape polyhedron(const Polyhedron& m, std::vector<TopoDS_Shape>& faces) {
  BRep_Builder b;
  const double tol = m.tolerance;
  const std::size_t n = m.points.size() / 3;
  std::vector<gp_Pnt> points(n);
  std::vector<TopoDS_Vertex> vertices(n);
  for (std::size_t i = 0; i < n; ++i) {
    points[i] = gp_Pnt(m.points[i * 3], m.points[i * 3 + 1], m.points[i * 3 + 2]);
    b.MakeVertex(vertices[i], points[i], tol);
  }
  std::map<std::array<std::uint32_t, 3>, TopoDS_Edge> edges;
  const auto edge = [&](std::uint32_t p, std::uint32_t q, std::uint32_t copy) {
    const std::uint32_t lo = std::min(p, q), hi = std::max(p, q);
    const auto [it, fresh] = edges.try_emplace({lo, hi, copy});
    if (fresh) {
      const gp_Vec d(points[lo], points[hi]);
      b.MakeEdge(it->second, new Geom_Line(points[lo], gp_Dir(d)), tol);
      b.Add(it->second, vertices[lo].Oriented(TopAbs_FORWARD));
      b.Add(it->second, vertices[hi].Oriented(TopAbs_REVERSED));
      b.Range(it->second, 0.0, d.Magnitude());
    }
    return it->second.Oriented(p < q ? TopAbs_FORWARD : TopAbs_REVERSED);
  };
  std::vector<TopoDS_Shell> shells(m.solid.size());
  for (TopoDS_Shell& s : shells) b.MakeShell(s);
  std::size_t at = 0;
  for (std::size_t f = 0; f < m.shell.size(); ++f) {
    const double* p = &m.planes[f * 6];
    TopoDS_Face face;
    b.MakeFace(face, new Geom_Plane(gp_Pnt(p[0], p[1], p[2]), gp_Dir(p[3], p[4], p[5])), tol);
    for (std::uint32_t loops = m.loops[at++]; loops > 0; --loops) {
      TopoDS_Wire wire;
      b.MakeWire(wire);
      const std::uint32_t len = m.loops[at++];
      for (std::uint32_t k = 0; k < len; ++k) b.Add(wire, edge(m.loops[at + k], m.loops[at + (k + 1) % len], m.loops[at + len + k]));
      at += 2 * len;
      wire.Closed(true);
      b.Add(face, wire);
    }
    faces.push_back(face);
    b.Add(shells[m.shell[f]], face);
  }
  std::vector<TopoDS_Shape> bodies;
  std::vector<TopoDS_Solid> solids;
  for (std::size_t s = 0; s < shells.size(); ++s) {
    if (m.solid[s] < 0) {
      bodies.push_back(shells[s]);
      continue;
    }
    shells[s].Closed(true);
    while (solids.size() <= std::size_t(m.solid[s])) {
      solids.emplace_back();
      b.MakeSolid(solids.back());
    }
  }
  // Outer shells come first within each solid.
  for (std::size_t s = 0; s < shells.size(); ++s)
    if (m.solid[s] >= 0) b.Add(solids[m.solid[s]], shells[s]);
  bodies.insert(bodies.end(), solids.begin(), solids.end());
  if (bodies.size() == 1) return bodies[0];
  TopoDS_Compound all;
  b.MakeCompound(all);
  for (const TopoDS_Shape& s : bodies) b.Add(all, s);
  return all;
}

}  // namespace

struct Exporter::State {
  occ::handle<TDocStd_Document> doc = new_xcaf();
  occ::handle<XCAFDoc_ShapeTool> shapes = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  occ::handle<XCAFDoc_ColorTool> colors = XCAFDoc_DocumentTool::ColorTool(doc->Main());
  std::vector<TDF_Label> labels;

  std::uint32_t add(const TDF_Label& l, rust::Str name) {
    if (l.IsNull()) throw std::runtime_error("A part cannot be saved.");
    TDataStd_Name::Set(l, TCollection_ExtendedString(std::string(name).c_str(), true));
    labels.push_back(l);
    return std::uint32_t(labels.size() - 1);
  }
  void color(const TDF_Label& l, const float* c) {
    if (c[3] < 0) return;
    colors->SetColor(l, Quantity_ColorRGBA(Quantity_Color(c[0], c[1], c[2], Quantity_TOC_sRGB), c[3]), XCAFDoc_ColorSurf);
  }
  std::uint32_t product(const TopoDS_Shape& shape, const std::vector<TopoDS_Shape>& faces, rust::Str name,
                        const std::array<float, 4>& own, rust::Slice<const float> face_colors) {
    const TDF_Label l = shapes->AddShape(shape, false);
    const std::uint32_t id = add(l, name);
    color(l, own.data());
    for (std::size_t f = 0; f < faces.size() && f * 4 + 3 < face_colors.size(); ++f) {
      const float* c = &face_colors[f * 4];
      if (c[3] < 0 || std::equal(own.begin(), own.end(), c)) continue;
      const TDF_Label sub = shapes->AddSubShape(l, faces[f]);
      if (!sub.IsNull()) color(sub, c);
    }
    return id;
  }
};

Exporter::Exporter() : s_(std::make_unique<State>()) {}
Exporter::~Exporter() = default;
std::unique_ptr<Exporter> new_exporter() { return std::make_unique<Exporter>(); }

std::uint32_t Exporter::add_brep(rust::Slice<const std::uint8_t> bytes, const Xf& xf, rust::Str name,
                                 const std::array<float, 4>& color, rust::Slice<const float> face_colors) {
  std::istringstream is(std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()), std::ios::binary);
  TopoDS_Shape shape;
  BinTools::Read(shape, is);
  if (shape.IsNull()) throw std::runtime_error("A CAD body could not be loaded.");
  shape = placed(shape, xf);
  ShapeMap map;
  TopExp::MapShapes(shape, TopAbs_FACE, map);
  std::vector<TopoDS_Shape> faces;
  for (int i = 1; i <= map.Extent(); ++i) faces.push_back(map(i));
  return s_->product(shape, faces, name, color, face_colors);
}

std::uint32_t Exporter::add_mesh(const Polyhedron& mesh, rust::Str name, const std::array<float, 4>& color,
                                 rust::Slice<const float> face_colors) {
  std::vector<TopoDS_Shape> faces;
  const TopoDS_Shape shape = polyhedron(mesh, faces);
  return s_->product(shape, faces, name, color, face_colors);
}

std::uint32_t Exporter::add_assembly(rust::Str name) { return s_->add(s_->shapes->NewShape(), name); }

void Exporter::add_component(std::uint32_t assembly, std::uint32_t child, const Xf& xf) {
  const TDF_Label l = s_->shapes->AddComponent(s_->labels.at(assembly), s_->labels.at(child), TopLoc_Location(to_trsf(xf)));
  occ::handle<TDataStd_Name> name;
  if (!l.IsNull() && s_->labels[child].FindAttribute(TDataStd_Name::GetID(), name)) TDataStd_Name::Set(l, name->Get());
}

void Exporter::write(rust::Str rformat, rust::Str rpath) {
  const std::string format(rformat), path(rpath);
  occ::handle<Progress> progress = new Progress();
  s_->shapes->UpdateAssemblies();
  bool ok = false;
  if (format == "step") {
    STEPCAFControl_Writer w;
    w.SetColorMode(true);
    w.SetNameMode(true);
    w.SetLayerMode(false);
    w.SetPropsMode(false);
    ok = w.Transfer(s_->doc, STEPControl_AsIs, nullptr, progress->Start()) && w.Write(path.c_str()) == IFSelect_RetDone;
  } else if (format == "iges") {
    IGESControl_Controller::Init();
    // Solids instead of loose faces
    Interface_Static::SetIVal("write.iges.brep.mode", 1);
    IGESCAFControl_Writer w;
    w.SetColorMode(true);
    w.SetNameMode(true);
    ok = w.Transfer(s_->doc, progress->Start());
    if (ok) {
      w.ComputeModel();
      ok = w.Write(path.c_str());
    }
  } else if (format == "brep") {
    Labels roots;
    s_->shapes->GetFreeShapes(roots);
    BRep_Builder b;
    TopoDS_Compound all;
    b.MakeCompound(all);
    TopoDS_Shape one;
    for (const TDF_Label& l : roots) b.Add(all, one = XCAFDoc_ShapeTool::GetShape(l));
    ok = BRepTools::Write(roots.Length() == 1 ? one : TopoDS_Shape(all), path.c_str());
  }
  if (!ok) throw std::runtime_error("The model cannot be saved in this format.");
}

// ------------------------------------------------------------------ fixtures

namespace {

TopoDS_Shape plate() {
  const TopoDS_Shape box = BRepPrimAPI_MakeBox(100.0, 60.0, 20.0).Shape();
  const TopoDS_Shape hole = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(50, 30, -5), gp_Dir(0, 0, 1)), 5.0, 30.0).Shape();
  return BRepAlgoAPI_Cut(box, hole).Shape();
}

TopoDS_Shape bolt(double r, double h) {
  const TopoDS_Shape shaft = BRepPrimAPI_MakeCylinder(r, h).Shape();
  return shaft;
}

TopLoc_Location at(double x, double y, double z) {
  gp_Trsf t;
  t.SetTranslation(gp_Vec(x, y, z));
  return TopLoc_Location(t);
}

}  // namespace

void write_fixture(rust::Str rkind, rust::Str rpath, std::uint32_t count) {
  const std::string kind(rkind), path(rpath);
  const std::string ext = path.substr(path.find_last_of('.') + 1);
  occ::handle<TDocStd_Document> doc = new_xcaf();
  occ::handle<XCAFDoc_ShapeTool> st = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  occ::handle<XCAFDoc_ColorTool> ct = XCAFDoc_DocumentTool::ColorTool(doc->Main());
  const auto name = [](const TDF_Label& l, const std::string& n) {
    TDataStd_Name::Set(l, TCollection_ExtendedString(n.c_str(), true));
  };
  const auto color = [&](const TDF_Label& l, double r, double g, double b) {
    ct->SetColor(l, Quantity_Color(r, g, b, Quantity_TOC_sRGB), XCAFDoc_ColorSurf);
  };

  TopoDS_Shape single;
  if (kind == "plate") {
    single = plate();
    const TDF_Label l = st->AddShape(single, false);
    name(l, "Lochplatte");
    color(l, 0.8, 0.2, 0.2);
    ShapeMap faces;
    TopExp::MapShapes(single, TopAbs_FACE, faces);
    TDF_Label f = st->AddSubShape(l, faces(1));
    if (!f.IsNull()) color(f, 0.2, 0.8, 0.2);
  } else if (kind == "sphere") {
    single = BRepPrimAPI_MakeSphere(10.0).Shape();
    name(st->AddShape(single, false), "Kugel");
  } else if (kind == "assembly") {
    // root > plate, subassembly "Schrauben" > count bolts sharing one part
    const TDF_Label p = st->AddShape(plate(), false);
    name(p, "Grundplatte Ä");
    color(p, 0.3, 0.5, 0.9);
    const TDF_Label b = st->AddShape(bolt(4.0, 30.0), false);
    name(b, "Bolzen");
    color(b, 0.9, 0.7, 0.1);
    const TDF_Label sub = st->NewShape();
    name(sub, "Schrauben");
    for (std::uint32_t i = 0; i < count; ++i) st->AddComponent(sub, b, at(10.0 + 12.0 * i, 10, 20));
    const TDF_Label root = st->NewShape();
    name(root, "Testbaugruppe");
    st->AddComponent(root, p, TopLoc_Location());
    st->AddComponent(root, sub, at(0, 0, 5));
    st->UpdateAssemblies();
  } else if (kind == "many") {
    // count different filleted parts in groups of 25
    const TDF_Label root = st->NewShape();
    name(root, "Großbaugruppe");
    TDF_Label group;
    for (std::uint32_t i = 0; i < count; ++i) {
      if (i % 25 == 0) {
        group = st->NewShape();
        name(group, "Gruppe " + std::to_string(i / 25 + 1));
      }
      const double h = 8.0 + (i % 13);
      const TopoDS_Shape box = BRepPrimAPI_MakeBox(20.0, 15.0, h).Shape();
      BRepFilletAPI_MakeFillet fillet(box);
      for (TopExp_Explorer ex(box, TopAbs_EDGE); ex.More(); ex.Next()) fillet.Add(2.0, TopoDS::Edge(ex.Current()));
      const TopoDS_Shape hole =
          BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(10, 7.5, -1), gp_Dir(0, 0, 1)), 2.0 + (i % 5) * 0.5, h + 2).Shape();
      const TDF_Label l = st->AddShape(BRepAlgoAPI_Cut(fillet.Shape(), hole).Shape(), false);
      name(l, "Teil " + std::to_string(i + 1));
      color(l, 0.3 + (i % 7) * 0.1, 0.4 + (i % 5) * 0.1, 0.5 + (i % 3) * 0.2);
      st->AddComponent(group, l, at((i % 50) * 24.0, (i / 50) * 20.0, 0));
      if (i % 25 == 24 || i + 1 == count) st->AddComponent(root, group, TopLoc_Location());
    }
    st->UpdateAssemblies();
  } else {
    throw std::invalid_argument("unknown fixture");
  }

  bool ok = false;
  if (ext == "step" || ext == "stp") {
    STEPCAFControl_Writer w;
    w.SetColorMode(true);
    w.SetNameMode(true);
    ok = w.Transfer(doc) && w.Write(path.c_str()) == IFSelect_RetDone;
  } else if (ext == "igs" || ext == "iges") {
    IGESControl_Writer w;
    ok = w.AddShape(single);
    w.ComputeModel();
    ok = ok && w.Write(path.c_str());
  } else if (ext == "brep") {
    ok = BRepTools::Write(single, path.c_str());
  } else if (ext == "bbrep") {
    ok = BinTools::Write(single, path.c_str());
  }
  if (!ok) throw std::runtime_error("fixture could not be written");
}

rust::String kernel_version() { return rust::String(OCC_VERSION_COMPLETE); }

void silence_kernel_output() { Message::DefaultMessenger()->ChangePrinters().Clear(); }

}  // namespace wb

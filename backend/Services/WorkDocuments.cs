using System.IO.Compression;
using System.Xml.Linq;
using DocumentFormat.OpenXml.Packaging;
using W = DocumentFormat.OpenXml.Wordprocessing;
using LujProj.Endpoints;

namespace LujProj.Services;

public static class WorkDocuments
{
    public static byte[] Article(StudentWorkEndpoints.WorkDocumentRequest request, string student)
    {
        using var buffer = new MemoryStream();
        using (var document = WordprocessingDocument.Create(buffer, DocumentFormat.OpenXml.WordprocessingDocumentType.Document))
        {
            var part = document.AddMainDocumentPart();
            var body = new W.Body(Paragraph(request.Title, true), Paragraph(student, false));
            foreach (var section in request.Sections.Where(section => !string.IsNullOrWhiteSpace(section.Body)))
            {
                body.Append(Paragraph(section.Heading, true));
                foreach (var line in section.Body.ReplaceLineEndings("\n").Split('\n'))
                    body.Append(Paragraph(line, false));
            }
            part.Document = new W.Document(body);
        }
        return buffer.ToArray();
    }

    private static W.Paragraph Paragraph(string text, bool heading) =>
        new(new W.ParagraphProperties(new W.BiDi(), new W.Justification { Val = W.JustificationValues.Right }),
            new W.Run(new W.RunProperties(
                new W.RunFonts { Ascii = "Arial", HighAnsi = "Arial", ComplexScript = "Arial" },
                new W.FontSize { Val = heading ? "34" : "25" },
                new W.FontSizeComplexScript { Val = heading ? "34" : "25" },
                new W.RightToLeftText(),
                new W.Bold { Val = heading }, new W.BoldComplexScript { Val = heading }),
                new W.Text(text) { Space = DocumentFormat.OpenXml.SpaceProcessingModeValues.Preserve }));

    // A small editable Open XML presentation with one slide per non-empty section.
    public static byte[] Presentation(StudentWorkEndpoints.WorkDocumentRequest request, string student)
    {
        var slides = new[] { new StudentWorkEndpoints.WorkSection(request.Title, student) }
            .Concat(request.Sections.Where(section => !string.IsNullOrWhiteSpace(section.Body))).ToArray();
        using var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            var p = (XNamespace)"http://schemas.openxmlformats.org/presentationml/2006/main";
            var a = (XNamespace)"http://schemas.openxmlformats.org/drawingml/2006/main";
            var r = (XNamespace)"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
            var rel = (XNamespace)"http://schemas.openxmlformats.org/package/2006/relationships";
            var ct = (XNamespace)"http://schemas.openxmlformats.org/package/2006/content-types";

            void Add(string path, XElement root)
            {
                using var output = zip.CreateEntry(path).Open();
                new XDocument(root).Save(output);
            }
            XElement Relationship(string id, string type, string target) =>
                new(rel + "Relationship", new XAttribute("Id", id), new XAttribute("Type", $"{r}/{type}"), new XAttribute("Target", target));
            XElement Override(string path, string type) =>
                new(ct + "Override", new XAttribute("PartName", path), new XAttribute("ContentType", $"application/vnd.openxmlformats-officedocument.presentationml.{type}+xml"));

            Add("[Content_Types].xml", new XElement(ct + "Types",
                new XElement(ct + "Default", new XAttribute("Extension", "rels"), new XAttribute("ContentType", "application/vnd.openxmlformats-package.relationships+xml")),
                Override("/ppt/presentation.xml", "presentation.main"), Override("/ppt/slideMasters/slideMaster1.xml", "slideMaster"),
                Override("/ppt/slideLayouts/slideLayout1.xml", "slideLayout"),
                slides.Select((_, index) => Override($"/ppt/slides/slide{index + 1}.xml", "slide"))));
            Add("_rels/.rels", new XElement(rel + "Relationships", Relationship("rId1", "officeDocument", "ppt/presentation.xml")));
            Add("ppt/presentation.xml", new XElement(p + "presentation",
                new XElement(p + "sldMasterIdLst", new XElement(p + "sldMasterId", new XAttribute("id", "2147483648"), new XAttribute(r + "id", "master"))),
                new XElement(p + "sldIdLst", slides.Select((_, index) =>
                    new XElement(p + "sldId", new XAttribute("id", 256 + index), new XAttribute(r + "id", $"slide{index + 1}")))),
                new XElement(p + "sldSz", new XAttribute("cx", 12192000), new XAttribute("cy", 6858000)),
                new XElement(p + "notesSz", new XAttribute("cx", 6858000), new XAttribute("cy", 9144000))));
            Add("ppt/_rels/presentation.xml.rels", new XElement(rel + "Relationships",
                Relationship("master", "slideMaster", "slideMasters/slideMaster1.xml"),
                slides.Select((_, index) => Relationship($"slide{index + 1}", "slide", $"slides/slide{index + 1}.xml"))));
            XElement Group(params object[] children) => new(p + "spTree",
                new XElement(p + "nvGrpSpPr", new XElement(p + "cNvPr", new XAttribute("id", 1), new XAttribute("name", "")), new XElement(p + "cNvGrpSpPr"), new XElement(p + "nvPr")),
                new XElement(p + "grpSpPr"), children);
            XElement Color(string value) => new(a + "solidFill", new XElement(a + "srgbClr", new XAttribute("val", value)));
            XElement Box(int id, string name, int y, int height, string text, int size, string color) => new(p + "sp",
                new XElement(p + "nvSpPr", new XElement(p + "cNvPr", new XAttribute("id", id), new XAttribute("name", name)),
                    new XElement(p + "cNvSpPr", new XAttribute("txBox", "1")), new XElement(p + "nvPr")),
                new XElement(p + "spPr", new XElement(a + "xfrm",
                    new XElement(a + "off", new XAttribute("x", 840000), new XAttribute("y", y)),
                    new XElement(a + "ext", new XAttribute("cx", 10512000), new XAttribute("cy", height)))),
                new XElement(p + "txBody", new XElement(a + "bodyPr", new XAttribute("wrap", "square"),
                    new XElement(a + "normAutofit")), new XElement(a + "lstStyle"),
                    text.ReplaceLineEndings("\n").Split('\n').Select(line => new XElement(a + "p",
                        new XElement(a + "pPr", new XAttribute("algn", "r"), new XAttribute("rtl", "1")),
                        new XElement(a + "r", new XElement(a + "rPr", new XAttribute("lang", "ar-JO"),
                            new XAttribute("sz", size), Color(color), new XElement(a + "latin", new XAttribute("typeface", "Arial")),
                            new XElement(a + "cs", new XAttribute("typeface", "Arial"))), new XElement(a + "t", line))))));

            var colorMap = new[] { "bg1:lt1", "tx1:dk1", "bg2:lt2", "tx2:dk2", "accent1:accent1", "accent2:accent2", "accent3:accent3", "accent4:accent4", "accent5:accent5", "accent6:accent6", "hlink:hlink", "folHlink:folHlink" };
            Add("ppt/slideMasters/slideMaster1.xml", new XElement(p + "sldMaster", new XElement(p + "cSld", Group()),
                new XElement(p + "clrMap", colorMap.Select(pair => pair.Split(':')).Select(pair => new XAttribute(pair[0], pair[1]))),
                new XElement(p + "sldLayoutIdLst", new XElement(p + "sldLayoutId", new XAttribute("id", "2147483649"), new XAttribute(r + "id", "layout")))));
            Add("ppt/slideMasters/_rels/slideMaster1.xml.rels", new XElement(rel + "Relationships", Relationship("layout", "slideLayout", "../slideLayouts/slideLayout1.xml")));
            Add("ppt/slideLayouts/slideLayout1.xml", new XElement(p + "sldLayout", new XAttribute("type", "blank"), new XElement(p + "cSld", Group())));
            Add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", new XElement(rel + "Relationships", Relationship("master", "slideMaster", "../slideMasters/slideMaster1.xml")));
            for (var index = 0; index < slides.Length; index++)
            {
                var slide = slides[index];
                Add($"ppt/slides/slide{index + 1}.xml", new XElement(p + "sld", new XElement(p + "cSld",
                    new XElement(p + "bg", new XElement(p + "bgPr", Color("F3F7FC"), new XElement(a + "effectLst"))),
                    Group(Box(2, "Title", 750000, 1000000, slide.Heading, 3400, "173B60"),
                        Box(3, "Content", 2050000, 4100000, slide.Body, 2400, "253849")))));
                Add($"ppt/slides/_rels/slide{index + 1}.xml.rels", new XElement(rel + "Relationships", Relationship("layout", "slideLayout", "../slideLayouts/slideLayout1.xml")));
            }
        }
        return stream.ToArray();
    }
}

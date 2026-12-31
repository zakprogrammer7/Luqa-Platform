using System.Globalization;
using System.Text;
using LujProj.Models;
using QuestPDF;
using QuestPDF.Drawing;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace LujProj.Services;

/// <summary>Renders one student's information on the YAFFAROOT letterhead.</summary>
/// <remarks>The student's password is deliberately left out of the file.</remarks>
public sealed class StudentPdfService
{
    private const string Blue = "#0A6AA1";
    private const string Navy = "#141B34";
    private const string Muted = "#5B6478";
    private const string Stripe = "#F3F7FA";
    private const string Line = "#D5DEE6";
    private const string Missing = "غير محدد";

    private readonly byte[] header;
    private readonly byte[] footer;
    private readonly byte[] signature;

    public StudentPdfService()
    {
        var folder = Path.Combine(AppContext.BaseDirectory, "Template", "student-pdf");
        header = File.ReadAllBytes(Path.Combine(folder, "header.png"));
        footer = File.ReadAllBytes(Path.Combine(folder, "footer.png"));
        signature = File.ReadAllBytes(Path.Combine(folder, "signature.png"));

        Settings.License = LicenseType.Community;
        // A rare character without a glyph (an emoji in the notes) must not block the download.
        Settings.ThrowOnMissingTextGlyphs = false;
        foreach (var font in Directory.GetFiles(Path.Combine(folder, "fonts"), "*.ttf"))
        {
            using var stream = File.OpenRead(font);
            FontManager.RegisterFontFromStream(stream);
        }
    }

    public byte[] Generate(Student student) => Document.Create(document => document.Page(page =>
    {
        page.Size(PageSizes.A4);
        page.ContentFromRightToLeft();
        page.DefaultTextStyle(style => style
            .FontFamily("Noto Sans Arabic", "Noto Sans")
            .FontSize(11)
            .FontColor(Navy));

        page.Background().Column(column => column.Item().Image(header).FitWidth());
        page.Foreground().AlignBottom().Image(footer).FitWidth();

        // Same margins as the Word template.
        page.MarginTop(44.1f, Unit.Millimetre);
        page.MarginBottom(28.2f, Unit.Millimetre);
        page.MarginHorizontal(20, Unit.Millimetre);

        page.Content().Column(column =>
        {
            column.Item().Text("بيانات الطالب").FontSize(12).FontColor(Blue).Bold();
            column.Item().PaddingTop(2).Text(student.Name).FontSize(20).Bold();
            column.Item().PaddingTop(8).PaddingBottom(14).LineHorizontal(1.5f).LineColor(Blue);

            column.Item().Border(0.75f).BorderColor(Line).Table(table =>
            {
                table.ColumnsDefinition(columns =>
                {
                    columns.ConstantColumn(130);
                    columns.RelativeColumn();
                });

                var row = 0;
                void Row(string label, Action<IContainer> value)
                {
                    var background = row++ % 2 == 0 ? Stripe : "#FFFFFF";
                    table.Cell().Background(background).PaddingVertical(9).PaddingHorizontal(12)
                        .Text(label).FontColor(Muted).Bold();
                    value(table.Cell().Background(background).PaddingVertical(9).PaddingHorizontal(12));
                }

                Row("الرقم الأكاديمي", cell => Value(cell, student.AcademicId));
                Row("اسم المستخدم", cell => Value(cell, student.Username));
                Row("البريد الإلكتروني", cell => Value(cell, student.Email));
                Row("المعلم", cell => Value(cell, student.TeacherName));
                Row("الرصيد", cell => Value(cell, student.Balance.ToString("N2", CultureInfo.InvariantCulture)));
                Row("مجلد الملفات", cell =>
                {
                    if (string.IsNullOrWhiteSpace(student.FilesFolderUrl))
                    {
                        Value(cell, null);
                        return;
                    }

                    cell.Text(text => text.Hyperlink("فتح مجلد الملفات", student.FilesFolderUrl)
                        .FontColor(Blue).Underline());
                });
            });

            column.Item().PaddingTop(18).PaddingBottom(6).EnsureSpace(40)
                .Text("ملاحظات").FontSize(12).FontColor(Blue).Bold();
            column.Item().BorderRight(3).BorderColor(Blue).Background(Stripe).Padding(12)
                .Text(string.IsNullOrWhiteSpace(student.Notes) ? "لا توجد ملاحظات" : WithoutEmoji(student.Notes))
                .LineHeight(1.5f);

            // The signature sits where the template has it, on the last page.
            column.Item().ExtendVertical().AlignBottom().ShowEntire().ContentFromLeftToRight()
                .PaddingTop(12).PaddingBottom(3.8f, Unit.Millimetre).PaddingLeft(114, Unit.Millimetre)
                .Width(55, Unit.Millimetre).Image(signature).FitWidth();
        });
    })).GeneratePdf();

    // The fonts have no emoji, which would print as empty boxes.
    private static string WithoutEmoji(string text) => string.Concat(text.EnumerateRunes()
        .Where(rune => rune.Value is not (0xFE0F or 0x200D)
            && !(rune.Value > 0xFFFF && Rune.GetUnicodeCategory(rune) is (UnicodeCategory.OtherSymbol or UnicodeCategory.ModifierSymbol))));

    private static void Value(IContainer cell, string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            cell.Text(Missing).FontColor(Muted);
            return;
        }

        // Emails and IDs keep their own left-to-right order but still line up on the right.
        var isArabic = value.Any(character => character is >= '\u0590' and <= '\u08FF');
        var text = cell.AlignRight().Text(value);
        if (!isArabic)
        {
            text.DirectionFromLeftToRight();
        }
    }
}

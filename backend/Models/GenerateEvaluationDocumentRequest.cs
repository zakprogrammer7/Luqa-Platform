using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

/// <summary>Contains the evaluation fields and evidence links used to fill the Word template.</summary>
public sealed record GenerateEvaluationDocumentRequest
{
    [Required, StringLength(200)]
    public required string TeacherName { get; init; }

    [Required, StringLength(100)]
    public required string Year { get; init; }

    // Left blank in the document when the student record has no value.
    [StringLength(200)]
    public string Doctor { get; init; } = "";

    // Left blank in the document when the student record has no value.
    [StringLength(100)]
    public string TeacherId { get; init; } = "";

    [Required]
    public required DateTimeOffset? Date { get; init; }

    [StringLength(2048)]
    public string? MainLink { get; init; }

    [Required, MaxLength(200)]
    public Dictionary<string, string> Links { get; init; } = [];
}

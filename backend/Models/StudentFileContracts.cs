using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

public sealed class SaveStudentFileRequest
{
    [Range(1, int.MaxValue)]
    public int StudentId { get; init; }

    [StringLength(2048)]
    public string? FolderUrl { get; init; }

    [Required, StringLength(2048)]
    public string DriveUrl { get; init; } = string.Empty;

    [Required, StringLength(300)]
    public string Name { get; init; } = string.Empty;
}

public sealed record StudentFileResponse(
    int Id,
    int StudentId,
    string FolderUrl,
    string DriveUrl,
    string Name)
{
    public static StudentFileResponse From(StudentFile file) => new(
        file.Id,
        file.StudentId,
        file.FolderUrl,
        file.DriveUrl,
        file.Name);
}

using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

public sealed class CreateStudentRequest
{
    [Required, StringLength(100)]
    public string AcademicId { get; init; } = string.Empty;

    [Required, StringLength(200)]
    public string Name { get; init; } = string.Empty;

    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [EmailAddress, Required, StringLength(320)]
    public string Email { get; init; } = string.Empty;

    [StringLength(200)]
    public string? TeacherName { get; init; }

    [StringLength(4000)]
    public string? Notes { get; init; }

    [Range(typeof(decimal), "0", "9999999999")]
    public decimal Balance { get; init; }

    [StringLength(2048)]
    public string? FilesFolderUrl { get; init; }

    [StringLength(2048)]
    public string? GoogleDriveUrl { get; init; }

    [StringLength(4000)]
    public string? Qualifications { get; init; }

    [StringLength(4000)]
    public string? Experiences { get; init; }

    [StringLength(4000)]
    public string? Courses { get; init; }

    [Required, MinLength(8), StringLength(256)]
    public string Password { get; init; } = string.Empty;
}

public sealed class UpdateStudentRequest
{
    [Required, StringLength(100)]
    public string AcademicId { get; init; } = string.Empty;

    [Required, StringLength(200)]
    public string Name { get; init; } = string.Empty;

    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [EmailAddress, Required, StringLength(320)]
    public string Email { get; init; } = string.Empty;

    [StringLength(200)]
    public string? TeacherName { get; init; }

    [StringLength(4000)]
    public string? Notes { get; init; }

    [Range(typeof(decimal), "0", "9999999999")]
    public decimal Balance { get; init; }

    [StringLength(2048)]
    public string? FilesFolderUrl { get; init; }

    [StringLength(2048)]
    public string? GoogleDriveUrl { get; init; }

    [StringLength(4000)]
    public string? Qualifications { get; init; }

    [StringLength(4000)]
    public string? Experiences { get; init; }

    [StringLength(4000)]
    public string? Courses { get; init; }

    [MinLength(8), StringLength(256)]
    public string? Password { get; init; }

    /// <summary>The procedures the student has; null leaves them as they are.</summary>
    [MaxLength(1000)]
    public int[]? ProcedureIds { get; init; }
}

public sealed class UpdateFilesFolderRequest
{
    [Required, StringLength(2048)]
    public string FilesFolderUrl { get; init; } = string.Empty;
}

public sealed record StudentResponse(
    int Id,
    string? AcademicId,
    string Name,
    string Username,
    string? TeacherName,
    string? Notes,
    decimal Balance,
    string? FilesFolderUrl,
    string? GoogleDriveUrl,
    string? Qualifications,
    string? Experiences,
    string? Courses,
    string Email,
    string Password,
    IReadOnlyList<int> ProcedureIds)
{
    /// <summary>The student must be loaded together with its procedures.</summary>
    public static StudentResponse From(Student student) => new(
        student.Id,
        student.AcademicId,
        student.Name,
        student.Username,
        student.TeacherName,
        student.Notes,
        student.Balance,
        student.FilesFolderUrl,
        student.GoogleDriveUrl,
        student.Qualifications,
        student.Experiences,
        student.Courses,
        student.Email,
        student.Password,
        student.Procedures.Select(item => item.Id).Order().ToArray());
}

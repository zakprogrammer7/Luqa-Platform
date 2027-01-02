namespace LujProj.Models;

public sealed class Student
{
    public int Id { get; set; }
    public string? AcademicId { get; set; }
    public required string Name { get; set; }
    public required string Username { get; set; }
    public string? TeacherName { get; set; }
    public string? Notes { get; set; }
    public decimal Balance { get; set; }
    public string? FilesFolderUrl { get; set; }
    public string? GoogleDriveUrl { get; set; }
    public string? Qualifications { get; set; }
    public string? Experiences { get; set; }
    public string? Courses { get; set; }
    public required string Email { get; set; }
    public required string Password { get; set; }
    public ICollection<StudentFile> Files { get; } = new List<StudentFile>();
    public ICollection<StudentTask> Tasks { get; } = new List<StudentTask>();

    /// <summary>The procedures already done for this student.</summary>
    public ICollection<Procedure> Procedures { get; } = new List<Procedure>();
}

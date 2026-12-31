namespace LujProj.Models;

public sealed class StudentFile
{
    public int Id { get; set; }
    public int StudentId { get; set; }
    public required string FolderUrl { get; set; }
    public required string DriveUrl { get; set; }
    public required string Name { get; set; }
    public Student? Student { get; set; }
}

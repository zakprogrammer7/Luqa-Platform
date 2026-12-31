namespace LujProj.Models;

public sealed class StudentTask
{
    public int Id { get; set; }
    public int StudentId { get; set; }
    public required string Type { get; set; }
    public decimal Price { get; set; }
    public string? Note { get; set; }
    public Student? Student { get; set; }
}

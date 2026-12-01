package com.besuge.api.model;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(
    name = "moments",
    indexes = {
        @Index(name = "idx_moments_mood", columnList = "mood"),
        @Index(name = "idx_moments_created", columnList = "created_at")
    }
)
public class MomentEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "author_id", nullable = false, foreignKey = @ForeignKey(name = "fk_moments_author"))
    private UserEntity author;

    @Column(nullable = false, length = 140)
    private String title;

    @Column(nullable = false, length = 600)
    private String story = "";

    @Column(nullable = false, length = 40)
    private String mood = "Daily Glow";

    @Column(name = "memory_date", nullable = false, length = 24)
    private String memoryDate;

    @Column(name = "media_url", nullable = false, length = 2048)
    private String mediaUrl;

    @Column(name = "media_type", nullable = false, length = 16)
    private String mediaType = "image";

    @Column(nullable = false, length = 24)
    private String visibility = "public";

    @Column(name = "reactions_count", nullable = false)
    private int reactionsCount = 0;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @OneToMany(mappedBy = "moment", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<MomentReactionEntity> reactions = new ArrayList<>();

    @PrePersist
    protected void onCreate() {
        Instant now = Instant.now();
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    protected void onUpdate() {
        updatedAt = Instant.now();
    }

    public Long getId() { return id; }
    public UserEntity getAuthor() { return author; }
    public void setAuthor(UserEntity author) { this.author = author; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getStory() { return story; }
    public void setStory(String story) { this.story = story; }
    public String getMood() { return mood; }
    public void setMood(String mood) { this.mood = mood; }
    public String getMemoryDate() { return memoryDate; }
    public void setMemoryDate(String memoryDate) { this.memoryDate = memoryDate; }
    public String getMediaUrl() { return mediaUrl; }
    public void setMediaUrl(String mediaUrl) { this.mediaUrl = mediaUrl; }
    public String getMediaType() { return mediaType; }
    public void setMediaType(String mediaType) { this.mediaType = mediaType; }
    public String getVisibility() { return visibility; }
    public void setVisibility(String visibility) { this.visibility = visibility; }
    public int getReactionsCount() { return reactionsCount; }
    public void setReactionsCount(int reactionsCount) { this.reactionsCount = reactionsCount; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}

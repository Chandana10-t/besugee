package com.besuge.api.repository;

import com.besuge.api.model.PostEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PostRepository extends JpaRepository<PostEntity, Long> {
    List<PostEntity> findByVisibilityOrderByCreatedAtDesc(String visibility);
    List<PostEntity> findByAuthorIdOrderByCreatedAtDesc(Long authorId);
}
